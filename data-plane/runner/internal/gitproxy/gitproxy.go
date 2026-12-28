package gitproxy

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync/atomic"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
)

type Serving struct {
	Remote string

	listener net.Listener
	server   *http.Server
	frozen   *atomic.Bool
	local    *localRepositories
	checking oneAtATime
}

// Serve passes on what git asks of the named repositories, and nothing else, with the token of the runner. It checks
// pushes in the checkouts of the workspace, which belong to an owner.
func Serve(
	controlPlane, token, subject, workspace string, repositories []string, as account.Owner, fetchOnly bool,
	transport http.RoundTripper,
) (*Serving, error) {
	base, err := url.Parse(controlPlane)
	if err != nil || !base.IsAbs() {
		return nil, fmt.Errorf("control plane url %q is not absolute", controlPlane)
	}
	for _, name := range append([]string{subject}, repositories...) {
		if !isPlain(name) {
			return nil, fmt.Errorf("%q cannot be part of an address", name)
		}
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("listen for git on loopback: %w", err)
	}

	prefix := "/" + subject + "/"
	frozen := &atomic.Bool{}
	local := &localRepositories{}
	checking := newOneAtATime()

	served := &Serving{
		Remote:   fmt.Sprintf("http://%s/%s", listener.Addr().String(), subject),
		listener: listener,
		server: &http.Server{
			Handler:           forwarding(base, token, prefix, workspace, repositories, as, fetchOnly, frozen, local, checking, newOneAtATime(), transport),
			ReadHeaderTimeout: 30 * time.Second,
		},
		frozen:   frozen,
		local:    local,
		checking: checking,
	}

	go func() {
		_ = served.server.Serve(listener)
	}()

	return served, nil
}

// Freeze refuses every later fetch and push it would forward; repositories it serves locally still answer.
func (s *Serving) Freeze() {
	if s != nil {
		s.frozen.Store(true)
	}
}

func (s *Serving) Close() error {
	if s == nil {
		return nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := s.server.Shutdown(ctx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}

	return nil
}

const receivePack = "git-receive-pack"

func forwarding(
	base *url.URL, token, prefix, workspace string, repositories []string, as account.Owner, fetchOnly bool,
	frozen *atomic.Bool, local *localRepositories, checking, telling oneAtATime,
	transport http.RoundTripper,
) http.Handler {
	client := &http.Client{
		Transport: transport,
		// A redirect would lead elsewhere than to git.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if bare, service, advertises, ok := localRequest(local, r, prefix); ok {
			serveLocally(w, r, bare, service, advertises)
			return
		}

		asked, ok := gitRequestOf(r, prefix, repositories)
		if !ok {
			http.NotFound(w, r)
			return
		}
		pushes := asked.service == receivePack

		if fetchOnly && pushes {
			http.Error(w, "this run may only fetch", http.StatusForbidden)
			return
		}

		if frozen.Load() {
			http.Error(w, "this run works from the commits it started with, so it cannot fetch", http.StatusForbidden)
			return
		}

		body := io.Reader(r.Body)
		var verified []string
		if pushes && !asked.advertises && r.Header.Get("Content-Encoding") == "" {
			if dir, ok := checkoutOf(workspace, asked.repository); ok {
				push, read, err := readCommands(r.Body)
				body = io.MultiReader(bytes.NewReader(read), r.Body)
				if err == nil {
					verified, err = checking.fastForwards(r.Context(), pushLimits, checkout{dir: dir, as: as}, push.updates)
					if wrong := (*falseObjectError)(nil); errors.As(err, &wrong) {
						refusePush(w, r.Body, push, fmt.Sprintf(
							"Nothing was pushed. Commit %.12s in the checkout is damaged: its content does not match its ID. Move the checkout aside, clone the repository again in its place, and commit your changes there.",
							wrong.id,
						))
						return
					}
					if errors.Is(err, errBusy) {
						refusePush(w, r.Body, push, "Nothing was pushed. Spotlight was still checking another push. Push again in a minute.")
						return
					}
					pushTeller{
						client: client, token: token, limits: changeLimits, checking: checking, telling: telling,
						at:     onward(base, prefix+asked.repository).String(),
						remote: "http://" + r.Context().Value(http.LocalAddrContextKey).(net.Addr).String() + prefix + asked.repository,
					}.told(r.Context(), checkout{dir: dir, as: as}, push.updates, verified)
				}
			}
		}

		path, query := asked.address()
		upstream := onward(base, prefix+path)
		upstream.RawQuery = query

		forwarded, err := http.NewRequestWithContext(
			r.Context(), r.Method, upstream.String(), body,
		)
		if err != nil {
			http.Error(w, "cannot reach the control plane", http.StatusBadGateway)
			return
		}

		for _, name := range carried {
			if value := r.Header.Get(name); value != "" {
				forwarded.Header.Set(name, value)
			}
		}
		forwarded.Header.Del(FastForwardsHeader)
		if len(verified) > 0 {
			forwarded.Header.Set(FastForwardsHeader, strings.Join(verified, ","))
		}
		if pushes {
			forwarded.Header.Set(ListsFilesHeader, "1")
		}
		forwarded.Header.Set("Authorization", "Bearer "+token)

		answered, err := client.Do(forwarded)
		if err != nil {
			http.Error(w, "cannot reach the control plane", http.StatusBadGateway)
			return
		}
		defer func() { _ = answered.Body.Close() }()

		for _, name := range answeredBack {
			if value := answered.Header.Get(name); value != "" {
				w.Header().Set(name, value)
			}
		}
		w.WriteHeader(answered.StatusCode)

		_, _ = io.Copy(flushing{w}, answered.Body)
	})
}

// onward is where the control plane takes what git asks at a path.
func onward(base *url.URL, path string) *url.URL {
	at := *base
	at.Path = strings.TrimRight(base.Path, "/") + "/api/git" + path
	at.RawPath = ""
	at.RawQuery = ""
	return &at
}

var carried = []string{
	"Content-Type",
	"Content-Encoding",
	"Accept",
	"Accept-Encoding",
	"Git-Protocol",
	"User-Agent",
}

var answeredBack = []string{"Content-Type", "Content-Encoding", "Cache-Control"}

type flushing struct{ w http.ResponseWriter }

func (f flushing) Write(p []byte) (int, error) {
	written, err := f.w.Write(p)
	if flusher, ok := f.w.(http.Flusher); ok {
		flusher.Flush()
	}
	return written, err
}
