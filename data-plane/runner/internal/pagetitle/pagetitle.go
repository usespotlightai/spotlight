package pagetitle

import (
	"context"
	"errors"
	"html"
	"io"
	"mime"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"usespotlight.ai/data-plane/protocol"
)

const (
	MaxLength = 120

	readLimit = 256 << 10
	timeout   = 2 * time.Second
	keepFor   = time.Minute
	retryIn   = 5 * time.Second
)

var titleTag = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title\s*>`)

var client = &http.Client{
	Timeout:   timeout,
	Transport: &http.Transport{Proxy: nil, DisableKeepAlives: true},
	CheckRedirect: func(next *http.Request, via []*http.Request) error {
		if len(via) >= 3 || !isLoopback(next.URL.Hostname()) {
			return http.ErrUseLastResponse
		}
		return nil
	},
}

func isLoopback(host string) bool {
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func hostOf(address string) string {
	switch ip := net.ParseIP(address); {
	case ip == nil, ip.IsUnspecified() && ip.To4() != nil, ip.IsLoopback() && ip.To4() != nil:
		return "127.0.0.1"
	case ip.IsUnspecified(), ip.IsLoopback():
		return "::1"
	default:
		return address
	}
}

func Of(ctx context.Context, port protocol.SandboxPort) (string, error) {
	url := "http://" + net.JoinHostPort(hostOf(port.Address), strconv.Itoa(port.Port)) + "/"
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	request.Header.Set("Accept", "text/html")

	response, err := client.Do(request)
	if err != nil {
		return "", err
	}
	defer response.Body.Close()

	kind, _, _ := mime.ParseMediaType(response.Header.Get("Content-Type"))
	if kind != "text/html" {
		return "", nil
	}

	page, err := io.ReadAll(io.LimitReader(response.Body, readLimit))
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) {
		return "", err
	}

	return titleIn(page), nil
}

func titleIn(page []byte) string {
	found := titleTag.FindSubmatch(page)
	if found == nil {
		return ""
	}

	text := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return ' '
		}
		return r
	}, html.UnescapeString(string(found[1])))
	text = strings.Join(strings.Fields(text), " ")

	if runes := []rune(text); len(runes) > MaxLength {
		text = strings.TrimSpace(string(runes[:MaxLength-1])) + "…"
	}
	return text
}

type read struct {
	title string
	at    time.Time
	ok    bool
}

type Titles struct {
	Fetch func(ctx context.Context, port protocol.SandboxPort) (string, error)
	Now   func() time.Time

	mu    sync.Mutex
	known map[string]read
}

func keyOf(port protocol.SandboxPort) string {
	return strconv.Itoa(port.Port) + "\x00" + port.Address + "\x00" + port.Cwd + "\x00" + strings.Join(port.Command, "\x00")
}

func (t *Titles) Add(ctx context.Context, ports []protocol.SandboxPort) []protocol.SandboxPort {
	fetch, now := t.Fetch, t.Now
	if fetch == nil {
		fetch = Of
	}
	if now == nil {
		now = time.Now
	}

	t.mu.Lock()
	defer t.mu.Unlock()

	known := make(map[string]read, len(ports))
	titled := make([]protocol.SandboxPort, len(ports))
	for i, each := range ports {
		key := keyOf(each)
		was, seen := t.known[key]

		wait := retryIn
		if was.ok {
			wait = keepFor
		}
		if !seen || now().Sub(was.at) >= wait {
			title, err := fetch(ctx, each)
			if err != nil {
				title = was.title
			}
			was = read{title: title, at: now(), ok: err == nil}
		}

		known[key] = was
		each.Title = was.title
		titled[i] = each
	}
	t.known = known
	return titled
}
