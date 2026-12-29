package runner

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/cgi"
	"net/http/httptest"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"usespotlight.ai/data-plane/control"
	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/config"
)

// A check runs what a repository names, so it could push with the runner's token if the proxy let it.
func TestACheckFetchesThroughTheProxyButNeverPushes(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	git := func(args ...string) string {
		t.Helper()
		output, err := exec.Command("git", append([]string{"-c", "user.name=T", "-c", "user.email=t@example.com"}, args...)...).CombinedOutput()
		if err != nil {
			t.Fatalf("git %q: %v: %s", args, err, output)
		}
		return strings.TrimSpace(string(output))
	}
	root := t.TempDir()
	origin := filepath.Join(root, "stack_1", "api")
	git("init", "--quiet", "--initial-branch", "main", origin)
	git("-C", origin, "commit", "--quiet", "--allow-empty", "--message", "start")
	git("-C", origin, "config", "http.receivepack", "true")
	base := git("-C", origin, "rev-parse", "HEAD")

	gitPath, err := exec.LookPath("git")
	if err != nil {
		t.Fatal(err)
	}
	backend := &cgi.Handler{
		Path: gitPath, Args: []string{"http-backend"}, Root: "/api/git",
		Env: []string{"GIT_PROJECT_ROOT=" + root, "GIT_HTTP_EXPORT_ALL=1"},
	}
	var mu sync.Mutex
	var pushes, results []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		if strings.Contains(r.URL.String(), "git-receive-pack") {
			pushes = append(pushes, r.Method+" "+r.URL.String())
		}
		if strings.HasSuffix(r.URL.Path, "/checks") {
			results = append(results, string(body))
		}
		mu.Unlock()
		if !strings.HasPrefix(r.URL.Path, "/api/git/") {
			_, _ = w.Write([]byte(`{}`))
			return
		}
		// CGI takes no chunked bodies, which the proxy sends.
		r.Body, r.ContentLength, r.TransferEncoding = io.NopCloser(bytes.NewReader(body)), int64(len(body)), nil
		backend.ServeHTTP(w, r)
	}))
	defer server.Close()
	client, err := control.New(server.URL, "made-up")
	if err != nil {
		t.Fatal(err)
	}
	r := runner{
		cfg: config.Config{URL: server.URL, Workspace: t.TempDir()}, log: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}

	r.check(context.Background(), client, protocol.StackCheck{
		StackID: "stack_1", Repository: "api", Base: base,
		Command: `git push origin HEAD:refs/heads/pushed 2>&1; echo "push ended with $?"`,
		Change:  protocol.StackChange{Steps: []protocol.CheckStep{{ID: "whole", StartsOver: true}}},
	})

	mu.Lock()
	defer mu.Unlock()
	if len(results) != 1 || !strings.Contains(results[0], "push ended with 128") || !strings.Contains(results[0], "403") {
		t.Errorf("told %q, want a check that ran and whose push was refused", results)
	}
	if len(pushes) != 0 {
		t.Errorf("a check's push reached the control plane: %q", pushes)
	}
	if got := git("-C", origin, "for-each-ref", "--format=%(refname)"); got != "refs/heads/main" {
		t.Errorf("the repository has %q, want only its own branch", got)
	}
}
