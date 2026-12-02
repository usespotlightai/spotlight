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
)

type Serving struct {
	Remote string

	listener net.Listener
	server   *http.Server
	frozen   *atomic.Bool
}

func Serve(controlPlane, token, subject, workspace string, fetchOnly bool, transport http.RoundTripper) (*Serving, error) {
	base, err := url.Parse(controlPlane)
	if err != nil || !base.IsAbs() {
		return nil, fmt.Errorf("control plane url %q is not absolute", controlPlane)
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("listen for git on loopback: %w", err)
	}

	prefix := "/" + subject + "/"
	frozen := &atomic.Bool{}

	served := &Serving{
		Remote:   fmt.Sprintf("http://%s/%s", listener.Addr().String(), subject),
		listener: listener,
		server: &http.Server{
			Handler:           forwarding(base, token, prefix, workspace, fetchOnly, frozen, transport),
			ReadHeaderTimeout: 30 * time.Second,
		},
		frozen: frozen,
	}

	go func() {
		_ = served.server.Serve(listener)
	}()

	return served, nil
}

// Freeze refuses every later fetch and push, so the remote stays as the checkouts last saw it.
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

func pushes(r *http.Request) bool {
	return strings.HasSuffix(r.URL.Path, "/"+receivePack) || r.URL.Query().Get("service") == receivePack
}

const frozenAnswer = "this run works from the commits it started with, so it cannot fetch"

func forwarding(
	base *url.URL, token, prefix, workspace string, fetchOnly bool, frozen *atomic.Bool, transport http.RoundTripper,
) http.Handler {
	client := &http.Client{Transport: transport}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, prefix) {
			http.NotFound(w, r)
			return
		}

		if fetchOnly && pushes(r) {
			http.Error(w, "this run may only fetch", http.StatusForbidden)
			return
		}

		if frozen.Load() {
			http.Error(w, frozenAnswer, http.StatusForbidden)
			return
		}

		body := io.Reader(r.Body)
		var verified []string
		if pushes(r) && r.Method == http.MethodPost && r.Header.Get("Content-Encoding") == "" {
			if repository, ok := checkoutOf(workspace, r.URL.Path, prefix); ok {
				updates, read, err := readCommands(r.Body)
				body = io.MultiReader(bytes.NewReader(read), r.Body)
				if err == nil {
					verified = fastForwards(r.Context(), repository, updates)
				}
			}
		}

		upstream := *base
		upstream.Path = strings.TrimSuffix(base.Path, "/") + "/api/git" + r.URL.Path
		upstream.RawQuery = r.URL.RawQuery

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
