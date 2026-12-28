package gitproxy_test

import (
	"bytes"
	"log/slog"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// A control plane from before hooks heard of later pushes has no such route, and pushes go on.
func TestAPushGoesOnWhenAnOlderControlPlaneAsksForNoFiles(t *testing.T) {
	var logged bytes.Buffer
	usual := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logged, nil)))
	t.Cleanup(func() { slog.SetDefault(usual) })

	var asked []string
	h := hostedBehind(t, "sha1", func(w http.ResponseWriter, r *http.Request) bool {
		if !strings.Contains(r.URL.Path, "/push/") {
			return false
		}
		asked = append(asked, r.URL.Path)
		http.NotFound(w, r)
		return true
	})
	checkout := filepath.Join(h.space, "api")
	gitIn(t, h.space, "clone", "--quiet", h.remote, checkout)
	gitIn(t, checkout, "switch", "--quiet", "--create", "task")
	h.write(checkout, "one")
	gitIn(t, checkout, "push", "--quiet", h.origin, "task")

	pushed := h.write(checkout, "two")
	if output, err := h.push(checkout, "origin", "task"); err != nil {
		t.Fatalf("push: %v: %s", err, output)
	}

	if got := gitIn(t, h.origin, "rev-parse", "task"); got != pushed {
		t.Errorf("the branch is at %s, want what was pushed, %s", got, pushed)
	}
	if want := []string{"/api/git/run_1/api/push/wanted"}; !slices.Equal(asked, want) {
		t.Errorf("asked %q, want %q", asked, want)
	}
	// It is no failure, so not every push leaves a warning.
	if strings.Contains(logged.String(), "level=WARN") {
		t.Errorf("warned: %s", logged.String())
	}
}
