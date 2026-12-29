package runner

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/control"
	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/config"
)

// told is a runner and what it tells the control plane, a line for each call.
func told(t *testing.T) (runner, *control.Client, *[]string) {
	t.Helper()
	heard := &[]string{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if !strings.HasSuffix(r.URL.Path, "/lease") {
			*heard = append(*heard, r.URL.Path+" "+string(body))
		}
		_, _ = w.Write([]byte(`{}`))
	}))
	t.Cleanup(server.Close)
	client, err := control.New(server.URL, "t")
	if err != nil {
		t.Fatal(err)
	}
	return runner{
		cfg: config.Config{URL: server.URL, Workspace: t.TempDir()}, log: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}, client, heard
}

func holdsOne(t *testing.T, heard []string, parts ...string) {
	t.Helper()
	if len(heard) != 1 {
		t.Fatalf("told %q, want one answer", heard)
	}
	for _, part := range parts {
		if !strings.Contains(heard[0], part) {
			t.Errorf("told %q, want %q in it", heard[0], part)
		}
	}
}

func TestSaysThatAStackWithoutARepositoryHasNoCheckout(t *testing.T) {
	r, client, heard := told(t)

	r.check(context.Background(), client, protocol.StackCheck{StackID: "stack_1", Base: "main"})

	holdsOne(t, *heard, "/api/change-stacks/stack_1/checks", protocol.SkipNoCheckout)
}

func TestSaysWhyItServesNoGitForACheck(t *testing.T) {
	r, client, heard := told(t)

	r.check(context.Background(), client, protocol.StackCheck{StackID: "stack_1", Base: "main", Repository: "../api"})

	holdsOne(t, *heard, "/api/change-stacks/stack_1/checks", protocol.SkipSetupFailed, "cannot be part of an address")
}

func TestSaysWhyItServesNoGitForAPushDiff(t *testing.T) {
	r, client, heard := told(t)

	r.diff(context.Background(), client, protocol.PushDiff{DiffID: "diff_1", Repository: "../api"})

	holdsOne(t, *heard, "/api/push-diffs/diff_1/failure", "cannot be part of an address")
}

func TestFetchesTheRepositoryOfACheckThroughTheProxy(t *testing.T) {
	r, client, heard := told(t)

	r.check(context.Background(), client, protocol.StackCheck{
		StackID: "stack_1", Base: "main", Repository: "acme/api",
		Change: protocol.StackChange{Steps: []protocol.CheckStep{{}}},
	})

	fetches(t, *heard, "/api/git/stack_1/acme/api/info/refs")
}

func TestFetchesTheRepositoryOfAPushDiffThroughTheProxy(t *testing.T) {
	r, client, heard := told(t)

	r.diff(context.Background(), client, protocol.PushDiff{
		DiffID: "diff_1", Repository: "acme/api", BaseTip: strings.Repeat("a", 40), Head: strings.Repeat("b", 40),
	})

	fetches(t, *heard, "/api/git/diff_1/acme/api/info/refs")
}

// fetches wants the first call to be git's, for the refs of the repository.
func fetches(t *testing.T, heard []string, path string) {
	t.Helper()
	if len(heard) == 0 || !strings.HasPrefix(heard[0], path) {
		t.Errorf("told %q, want git to ask for %s first", heard, path)
	}
}
