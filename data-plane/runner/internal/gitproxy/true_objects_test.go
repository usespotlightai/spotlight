package gitproxy_test

import (
	"bytes"
	"io"
	"net/http"
	"net/http/cgi"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/gitproxy"
)

// host is a git server of a real repository behind the proxy. Like the control plane, it takes a push only when the
// proxy vouches that it keeps every commit of the branch.
type host struct {
	t      *testing.T
	origin string
	remote string
	space  string
}

func hosted(t *testing.T, format string) host {
	t.Helper()
	return hostedBehind(t, format, func(http.ResponseWriter, *http.Request) bool { return false })
}

// hostedBehind first shows each request to a control plane, which says whether it answered.
func hostedBehind(t *testing.T, format string, answers func(http.ResponseWriter, *http.Request) bool) host {
	t.Helper()

	t.Setenv("HOME", t.TempDir())
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	root, space := t.TempDir(), t.TempDir()
	origin := filepath.Join(root, "api.git")
	gitIn(t, root, "init", "--quiet", "--bare", "--object-format", format, "--initial-branch", "main", origin)
	gitIn(t, origin, "config", "http.receivepack", "true")

	execPath := gitIn(t, root, "--exec-path")
	backend := &cgi.Handler{
		Path: filepath.Join(execPath, "git-http-backend"),
		Root: "/api/git/run_1",
		Env:  []string{"GIT_PROJECT_ROOT=" + root, "GIT_HTTP_EXPORT_ALL=1", "HOME=" + os.Getenv("HOME")},
	}
	control := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if answers(w, r) {
			return
		}
		if r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/git-receive-pack") &&
			r.Header.Get(gitproxy.FastForwardsHeader) == "" {
			_, _ = io.Copy(io.Discard, r.Body)
			http.Error(w, "the push is not known to keep every commit", http.StatusForbidden)
			return
		}
		// CGI takes no chunked bodies, which the proxy sends.
		body, _ := io.ReadAll(r.Body)
		r.Body, r.ContentLength, r.TransferEncoding = io.NopCloser(bytes.NewReader(body)), int64(len(body)), nil
		r.URL.Path = strings.Replace(r.URL.Path, "/run_1/api/", "/run_1/api.git/", 1)
		backend.ServeHTTP(w, r)
	}))
	t.Cleanup(control.Close)

	served, err := gitproxy.Serve(control.URL, "runner-token", "run_1", space, []string{"api"}, account.OwnerOf(nil), false, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = served.Close() })

	return host{t: t, origin: origin, remote: served.Remote + "/api", space: space}
}

func (h host) commit(dir, message string) string {
	h.t.Helper()
	gitIn(h.t, dir, "commit", "--quiet", "--allow-empty", "--message", message)
	return gitIn(h.t, dir, "rev-parse", "HEAD")
}

func (h host) push(dir string, args ...string) (string, error) {
	command := exec.Command("git", append([]string{"-C", dir, "push"}, args...)...)
	command.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	output, err := command.CombinedOutput()
	return string(output), err
}

// tampered makes the repository's own file of one commit hold another commit.
func (h host) tampered(repository, commit, holds string) {
	h.t.Helper()
	file := func(id string) string { return filepath.Join(repository, ".git", "objects", id[:2], id[2:]) }
	other, err := os.ReadFile(file(holds))
	if err != nil {
		h.t.Fatal(err)
	}
	if err := os.Remove(file(commit)); err != nil {
		h.t.Fatal(err)
	}
	if err := os.WriteFile(file(commit), other, 0o444); err != nil {
		h.t.Fatal(err)
	}
}

func TestKeepsTheCommitsOfOthersWhenTheCheckoutHoldsAFalseCommit(t *testing.T) {
	for _, format := range []string{"sha1", "sha256"} {
		t.Run(format, func(t *testing.T) {
			h := hosted(t, format)
			seed := filepath.Join(t.TempDir(), "seed")
			// A clone of an empty repository does not take its object format before git 2.41.
			gitIn(t, h.space, "init", "--quiet", "--object-format", format, "--initial-branch", "main", seed)
			gitIn(t, seed, "remote", "add", "origin", h.origin)
			start := h.commit(seed, "start")
			theirs := h.commit(seed, "theirs")
			gitIn(t, seed, "push", "--quiet", "origin", "main")

			checkout := filepath.Join(h.space, "api")
			gitIn(t, h.space, "clone", "--quiet", h.remote, checkout)
			gitIn(t, checkout, "reset", "--quiet", "--hard", start)
			middle := h.commit(checkout, "middle")
			last := h.commit(checkout, "last")

			if output, err := h.push(checkout, "--force", "origin", "main"); err == nil {
				t.Fatalf("a push that drops a commit was taken: %s", output)
			}

			other := filepath.Join(t.TempDir(), "other")
			gitIn(t, h.space, "clone", "--quiet", "--no-local", checkout, other)
			forged := gitIn(t, checkout, "commit-tree", last+"^{tree}", "-p", theirs, "-m", "forged")
			h.tampered(checkout, middle, forged)

			output, err := h.push(other, "--force", h.remote, last+":refs/heads/main")
			if head := gitIn(t, h.origin, "rev-parse", "main"); err == nil || head != theirs {
				t.Fatalf("the push replaced a commit of someone else (err %v): %s", err, output)
			}
			if want := "Commit " + middle[:12] + " in the checkout is damaged"; !strings.Contains(output, want) {
				t.Errorf("git says %q, want %q", output, want)
			}
		})
	}
}

func TestTakesAPushFromEveryKindOfCheckout(t *testing.T) {
	for name, cloned := range map[string][]string{
		"whole":               nil,
		"shallow":             {"--depth=1"},
		"without files":       {"--filter=blob:none"},
		"without folders":     {"--filter=tree:0"},
		"with lent objects":   {"--reference", "LENT"},
		"with packed history": {"--no-tags"},
	} {
		t.Run(name, func(t *testing.T) {
			h := hosted(t, "sha1")
			gitIn(t, h.origin, "config", "uploadpack.allowFilter", "true")
			gitIn(t, h.origin, "config", "uploadpack.allowAnySHA1InWant", "true")
			seed := filepath.Join(t.TempDir(), "seed")
			gitIn(t, h.space, "clone", "--quiet", h.origin, seed)
			gitIn(t, seed, "switch", "--quiet", "--create", "main")
			for _, content := range []string{"one", "two", "three"} {
				if err := os.WriteFile(filepath.Join(seed, "file"), []byte(content), 0o644); err != nil {
					t.Fatal(err)
				}
				gitIn(t, seed, "add", "file")
				h.commit(seed, content)
			}
			gitIn(t, seed, "push", "--quiet", "origin", "main")

			checkout := filepath.Join(h.space, "api")
			args := []string{"clone", "--quiet"}
			for _, each := range cloned {
				args = append(args, strings.Replace(each, "LENT", seed, 1))
			}
			gitIn(t, h.space, append(args, h.remote, checkout)...)
			h.commit(checkout, "mine")
			gitIn(t, checkout, "switch", "--quiet", "--create", "side", "HEAD~1")
			h.commit(checkout, "side")
			gitIn(t, checkout, "switch", "--quiet", "main")
			gitIn(t, checkout, "merge", "--quiet", "--no-edit", "side")
			head := gitIn(t, checkout, "rev-parse", "HEAD")
			if name == "with packed history" {
				gitIn(t, checkout, "gc", "--quiet", "--prune=now")
			}

			output, err := h.push(checkout, "origin", "main")
			if err != nil || gitIn(t, h.origin, "rev-parse", "main") != head {
				t.Fatalf("the push was not taken (err %v): %s", err, output)
			}
		})
	}
}
