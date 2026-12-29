package gitproxy_test

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/gitproxy"
)

type forwarded struct {
	path       string
	auth       string
	body       string
	userAgent  string
	gitService string
}

func upstream(t *testing.T, seen *forwarded) *httptest.Server {
	t.Helper()

	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		seen.path = r.URL.Path
		seen.auth = r.Header.Get("Authorization")
		seen.body = string(body)
		seen.userAgent = r.Header.Get("User-Agent")
		seen.gitService = r.URL.Query().Get("service")

		w.Header().Set("Content-Type", "application/x-git-upload-pack-advertisement")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("001e# service=git-upload-pack\n"))
	}))
}

func TestCarriesTheRunnerTokenTheWorkspaceNeverSees(t *testing.T) {
	seen := &forwarded{}
	control := upstream(t, seen)
	defer control.Close()

	served, err := gitproxy.Serve(control.URL, "runner-token", "run_1", "", []string{"api"}, account.OwnerOf(nil), false, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	defer func() { _ = served.Close() }()

	response, err := http.Get(served.Remote + "/api/info/refs?service=git-upload-pack")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	defer func() { _ = response.Body.Close() }()

	if response.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200", response.StatusCode)
	}
	if seen.auth != "Bearer runner-token" {
		t.Errorf("authorization = %q, want the runner's own token", seen.auth)
	}
	if seen.path != "/api/git/run_1/api/info/refs" {
		t.Errorf("path = %q, want the run's git path", seen.path)
	}
	if seen.gitService != "git-upload-pack" {
		t.Errorf("service = %q, want it carried through", seen.gitService)
	}
}

func TestRejectsAnotherRunsPath(t *testing.T) {
	seen := &forwarded{}
	control := upstream(t, seen)
	defer control.Close()

	served, err := gitproxy.Serve(control.URL, "runner-token", "run_1", "", []string{"api"}, account.OwnerOf(nil), false, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	defer func() { _ = served.Close() }()

	base := strings.TrimSuffix(served.Remote, "/run_1")

	response, err := http.Get(base + "/run_2/api/info/refs?service=git-upload-pack")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	defer func() { _ = response.Body.Close() }()

	if response.StatusCode != http.StatusNotFound {
		t.Fatalf("status = %d, want 404 for another run", response.StatusCode)
	}
	if seen.path != "" {
		t.Errorf("reached the control plane at %q, want nothing forwarded", seen.path)
	}
}

func TestCarriesAPackBothWays(t *testing.T) {
	seen := &forwarded{}
	control := upstream(t, seen)
	defer control.Close()

	served, err := gitproxy.Serve(control.URL, "runner-token", "run_1", "", []string{"api"}, account.OwnerOf(nil), false, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	defer func() { _ = served.Close() }()

	response, err := http.Post(
		served.Remote+"/api/git-receive-pack",
		"application/x-git-receive-pack-request",
		strings.NewReader("PACK-contents"),
	)
	if err != nil {
		t.Fatalf("post: %v", err)
	}
	defer func() { _ = response.Body.Close() }()

	if seen.body != "PACK-contents" {
		t.Errorf("body = %q, want the pack carried through", seen.body)
	}
	if seen.path != "/api/git/run_1/api/git-receive-pack" {
		t.Errorf("path = %q, want the receive-pack path", seen.path)
	}

	answered, _ := io.ReadAll(response.Body)
	if !strings.Contains(string(answered), "service=git-upload-pack") {
		t.Errorf("answer = %q, want what the control plane said", string(answered))
	}
}

func TestStopsServingWhenTheRunIsOver(t *testing.T) {
	seen := &forwarded{}
	control := upstream(t, seen)
	defer control.Close()

	served, err := gitproxy.Serve(control.URL, "runner-token", "run_1", "", []string{"api"}, account.OwnerOf(nil), false, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}

	remote := served.Remote
	if err := served.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}

	if _, err := http.Get(remote + "/info/refs"); err == nil {
		t.Error("the remote still answers, want it closed with the run")
	}
}

func TestAFetchOnlyRunFetchesButNeverPushes(t *testing.T) {
	seen := &forwarded{}
	control := upstream(t, seen)
	defer control.Close()

	served, err := gitproxy.Serve(control.URL, "runner-token", "run_1", "", []string{"api"}, account.OwnerOf(nil), true, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	defer func() { _ = served.Close() }()

	fetched, err := http.Get(served.Remote + "/api/info/refs?service=git-upload-pack")
	if err != nil {
		t.Fatalf("fetch: %v", err)
	}
	_ = fetched.Body.Close()
	if fetched.StatusCode != http.StatusOK {
		t.Errorf("fetching answered %d, want 200", fetched.StatusCode)
	}

	seen.path = ""
	advertised, err := http.Get(served.Remote + "/api/info/refs?service=git-receive-pack")
	if err != nil {
		t.Fatalf("advertise: %v", err)
	}
	_ = advertised.Body.Close()

	pushed, err := http.Post(served.Remote+"/api/git-receive-pack", "application/x-git-receive-pack-request", strings.NewReader("0000"))
	if err != nil {
		t.Fatalf("push: %v", err)
	}
	_ = pushed.Body.Close()

	if advertised.StatusCode != http.StatusForbidden || pushed.StatusCode != http.StatusForbidden {
		t.Errorf("pushing answered %d and %d, want 403 for both", advertised.StatusCode, pushed.StatusCode)
	}
	if seen.path != "" {
		t.Errorf("a push reached the control plane at %q", seen.path)
	}
}

func TestAFrozenRemoteRefusesFetchesAndPushes(t *testing.T) {
	seen := &forwarded{}
	control := upstream(t, seen)
	defer control.Close()

	served, err := gitproxy.Serve(control.URL, "runner-token", "run_1", "", []string{"api"}, account.OwnerOf(nil), true, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	defer func() { _ = served.Close() }()

	before, err := http.Get(served.Remote + "/api/info/refs?service=git-upload-pack")
	if err != nil {
		t.Fatalf("fetch: %v", err)
	}
	_ = before.Body.Close()
	if before.StatusCode != http.StatusOK {
		t.Fatalf("fetching before the freeze answered %d, want 200", before.StatusCode)
	}

	served.Freeze()
	seen.path = ""

	advertised, err := http.Get(served.Remote + "/api/info/refs?service=git-upload-pack")
	if err != nil {
		t.Fatalf("advertise: %v", err)
	}
	said, _ := io.ReadAll(advertised.Body)
	_ = advertised.Body.Close()

	fetched, err := http.Post(served.Remote+"/api/git-upload-pack", "application/x-git-upload-pack-request", strings.NewReader("0000"))
	if err != nil {
		t.Fatalf("fetch: %v", err)
	}
	_ = fetched.Body.Close()

	if advertised.StatusCode != http.StatusForbidden || fetched.StatusCode != http.StatusForbidden {
		t.Errorf("fetching answered %d and %d, want 403 for both", advertised.StatusCode, fetched.StatusCode)
	}
	if !strings.Contains(string(said), "commits it started with") {
		t.Errorf("the refusal says %q, want it to name why", said)
	}
	if seen.path != "" {
		t.Errorf("a frozen fetch reached the control plane at %q", seen.path)
	}
}

func TestALocallyServedRemoteTakesFetchesAndPushesWithoutTheControlPlane(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	seen := &forwarded{}
	control := upstream(t, seen)
	defer control.Close()

	served, err := gitproxy.Serve(control.URL, "runner-token", "run_1", "", []string{"api", "web"}, account.OwnerOf(nil), true, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	defer func() { _ = served.Close() }()

	run := func(dir string, args ...string) string {
		t.Helper()
		command := exec.Command("git", append([]string{"-C", dir}, args...)...)
		command.Env = append(os.Environ(), "GIT_AUTHOR_NAME=A", "GIT_AUTHOR_EMAIL=a@example.com",
			"GIT_COMMITTER_NAME=A", "GIT_COMMITTER_EMAIL=a@example.com")
		output, err := command.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, output)
		}
		return strings.TrimSpace(string(output))
	}

	work := t.TempDir()
	run(work, "init", "--quiet", "--initial-branch=main")
	run(work, "commit", "--quiet", "--allow-empty", "--message", "start")
	bare := filepath.Join(t.TempDir(), "api.git")
	run(work, "clone", "--quiet", "--bare", work, bare)

	served.ServeLocally("api", bare)
	served.Freeze()

	clone := filepath.Join(t.TempDir(), "api")
	run(filepath.Dir(clone), "clone", "--quiet", served.Remote+"/api", clone)
	run(clone, "commit", "--quiet", "--allow-empty", "--message", "replayed")
	run(clone, "push", "--quiet", "origin", "HEAD:refs/heads/task")

	if got, want := run(bare, "rev-parse", "refs/heads/task"), run(clone, "rev-parse", "HEAD"); got != want {
		t.Errorf("the local remote's task branch is %s, want the pushed %s", got, want)
	}
	if seen.path != "" {
		t.Errorf("the control plane was asked for %q", seen.path)
	}

	other, err := http.Get(served.Remote + "/web/info/refs?service=git-upload-pack")
	if err != nil {
		t.Fatalf("fetch: %v", err)
	}
	_ = other.Body.Close()
	if other.StatusCode != http.StatusForbidden {
		t.Errorf("a repository it does not serve locally answered %d after the freeze, want 403", other.StatusCode)
	}
}

func TestALocallyServedRemoteReadsAGzippedRequest(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	served, err := gitproxy.Serve("http://127.0.0.1:1", "runner-token", "run_1", "", []string{"api"}, account.OwnerOf(nil), true, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	defer func() { _ = served.Close() }()

	bare := filepath.Join(t.TempDir(), "api.git")
	if output, err := exec.Command("git", "init", "--quiet", "--bare", bare).CombinedOutput(); err != nil {
		t.Fatalf("init: %v\n%s", err, output)
	}
	served.ServeLocally("api", bare)

	post := func(body []byte) int {
		t.Helper()
		request, _ := http.NewRequest(http.MethodPost, served.Remote+"/api/git-receive-pack", bytes.NewReader(body))
		request.Header.Set("Content-Encoding", "gzip")
		answered, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatalf("post: %v", err)
		}
		_ = answered.Body.Close()
		return answered.StatusCode
	}

	var zipped bytes.Buffer
	writer := gzip.NewWriter(&zipped)
	_, _ = writer.Write([]byte("0000"))
	_ = writer.Close()

	if got := post(zipped.Bytes()); got != http.StatusOK {
		t.Errorf("a gzipped push answered %d, want 200", got)
	}
	if got := post([]byte("0000")); got != http.StatusBadRequest {
		t.Errorf("a body that is not gzip answered %d, want 400", got)
	}
}

func TestALocallyServedRemoteAnswersOnlyGitServices(t *testing.T) {
	served, err := gitproxy.Serve("http://127.0.0.1:1", "runner-token", "run_1", "", []string{"api"}, account.OwnerOf(nil), true, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	defer func() { _ = served.Close() }()
	served.ServeLocally("api", t.TempDir())
	served.Freeze()

	answered, err := http.Get(served.Remote + "/api/info/refs?service=git-upload-archive")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	_ = answered.Body.Close()
	if answered.StatusCode != http.StatusNotFound {
		t.Errorf("another service answered %d, want 404", answered.StatusCode)
	}
}
