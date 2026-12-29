package gitproxy_test

import (
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// The control plane keeps the answer of the hooks to a push, so the second of two pushes at once finds it.
func TestTwoPushesAtOnceAskTheHooksOneAfterTheOther(t *testing.T) {
	var asking, asked atomic.Int32
	h := hostedBehind(t, "sha1", func(w http.ResponseWriter, r *http.Request) bool {
		if !strings.HasSuffix(r.URL.Path, "/push/wanted") {
			return false
		}
		if asking.Add(1) > 1 {
			t.Error("a push asked while another was still asking")
		}
		asked.Add(1)
		time.Sleep(300 * time.Millisecond)
		asking.Add(-1)
		_, _ = w.Write([]byte(`{"lists":[]}`))
		return true
	})
	checkout := filepath.Join(h.space, "api")
	gitIn(t, h.space, "clone", "--quiet", h.remote, checkout)
	branches := []string{"HEAD:refs/heads/first", "HEAD:refs/heads/second"}
	h.write(checkout, "one")
	gitIn(t, checkout, append([]string{"push", "--quiet", h.origin}, branches...)...)
	h.write(checkout, "two")

	var pushes sync.WaitGroup
	for _, branch := range branches {
		pushes.Go(func() {
			if output, err := h.push(checkout, "origin", branch); err != nil {
				t.Errorf("push: %v: %s", err, output)
			}
		})
	}
	pushes.Wait()

	if got := asked.Load(); got != 2 {
		t.Errorf("asked %d times, want once for each push", got)
	}
}
