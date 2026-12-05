package pagetitle

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
)

func portOf(t *testing.T, server *httptest.Server) protocol.SandboxPort {
	t.Helper()
	host, text, _ := net.SplitHostPort(server.Listener.Addr().String())
	port, _ := strconv.Atoi(text)
	return protocol.SandboxPort{Port: port, Address: host}
}

func TestReadsTheTitleOfTheHTMLPageAServerServes(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte("<html><head><TITLE lang=en>\n  Directory &amp; files\t</TITLE></head></html>"))
	}))
	defer server.Close()

	title, err := Of(context.Background(), portOf(t, server))
	if err != nil || title != "Directory & files" {
		t.Errorf("title %q, %v", title, err)
	}
}

func TestReadsNoTitleFromAPageThatIsNotHTML(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"title":"<title>no</title>"}`))
	}))
	defer server.Close()

	if title, err := Of(context.Background(), portOf(t, server)); err != nil || title != "" {
		t.Errorf("title %q, %v", title, err)
	}
}

func TestShortensALongTitleAndDropsControlCharacters(t *testing.T) {
	got := titleIn([]byte("<title>a\u0007b " + strings.Repeat("x", 200) + "</title>"))

	if strings.ContainsRune(got, '\u0007') || len([]rune(got)) != MaxLength || !strings.HasPrefix(got, "a b x") {
		t.Errorf("title %q", got)
	}
}

func TestReadsATitleOnceAMinuteAndAgainSoonAfterAFailure(t *testing.T) {
	at := time.Unix(0, 0)
	fetched := 0
	fail := true
	titles := &Titles{
		Now: func() time.Time { return at },
		Fetch: func(context.Context, protocol.SandboxPort) (string, error) {
			fetched++
			if fail {
				return "", errors.New("not ready")
			}
			return "Vite App", nil
		},
	}
	ports := []protocol.SandboxPort{{Port: 5173, Address: "127.0.0.1", Command: []string{"node", "vite"}}}

	titles.Add(context.Background(), ports)
	at = at.Add(retryIn)
	fail = false
	if got := titles.Add(context.Background(), ports)[0].Title; got != "Vite App" || fetched != 2 {
		t.Fatalf("title %q after %d reads", got, fetched)
	}

	at = at.Add(keepFor - time.Second)
	if got := titles.Add(context.Background(), ports)[0].Title; got != "Vite App" || fetched != 2 {
		t.Errorf("title %q after %d reads", got, fetched)
	}
	at = at.Add(time.Second)
	titles.Add(context.Background(), ports)
	if fetched != 3 {
		t.Errorf("read %d times", fetched)
	}
}
