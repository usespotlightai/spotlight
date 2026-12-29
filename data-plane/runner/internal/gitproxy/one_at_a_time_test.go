package gitproxy

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
)

// pushing serves a checkout and sends pushes to it. The control plane says it took each that reaches it.
func pushing(t *testing.T, script string, within time.Duration) (served *Serving, push func(from, to string) string, ids []string) {
	t.Helper()
	workspace := t.TempDir()
	dir := filepath.Join(workspace, "api")
	if err := os.Rename(aRepo(t), dir); err != nil {
		t.Fatal(err)
	}
	ids = inARow(t, dir, "0", "1")
	saying(t, script)
	before := pushLimits
	pushLimits.time = within
	control := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		_, _ = io.WriteString(w, "taken, keeps: "+r.Header.Get(FastForwardsHeader))
	}))
	served, err := Serve(control.URL, "made-up", "run_1", workspace, []string{"api"}, account.OwnerOf(nil), false, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = served.Close()
		control.Close()
		pushLimits = before
	})
	return served, func(from, to string) string {
		body := packet(from+" "+to+" refs/heads/main\x00report-status\n") + "0000"
		response, err := http.Post(served.Remote+"/api/git-receive-pack", "application/x-git-receive-pack-request", strings.NewReader(body))
		if err != nil {
			return err.Error()
		}
		defer response.Body.Close()
		said, _ := io.ReadAll(response.Body)
		return string(said)
	}, ids
}

func atOnce(times int, push func() string) []string {
	answers := make([]string, times)
	var all sync.WaitGroup
	for at := range answers {
		all.Go(func() { answers[at] = push() })
	}
	all.Wait()
	return answers
}

func TestPushesAreCheckedOneAfterTheOther(t *testing.T) {
	busy := filepath.Join(t.TempDir(), "busy")
	// It says so when another check is still going on.
	_, push, ids := pushing(t, `case "$*" in *rev-list*) mkdir '`+busy+`' || exec touch '`+busy+`.twice'; sleep 0.3; "$GIT" "$@"; rmdir '`+busy+`'; exit;; esac
exec "$GIT" "$@"`, time.Minute)

	for _, answer := range atOnce(5, func() string { return push(ids[0], ids[1]) }) {
		if answer != "taken, keeps: refs%2Fheads%2Fmain" {
			t.Errorf("a push got %q", answer)
		}
	}
	if _, err := os.Stat(busy + ".twice"); err == nil {
		t.Error("two pushes were checked at once")
	}
}

func TestAPushThatWaitsTooLongIsRefusedAndSaysWhy(t *testing.T) {
	served, push, ids := pushing(t, `exec "$GIT" "$@"`, 3*time.Second)
	served.checking.busy <- struct{}{}
	const why = "ng refs/heads/main Nothing was pushed. Spotlight was still checking another push. Push again in a minute."
	began := time.Now()
	if answer := push(ids[0], ids[1]); !strings.Contains(answer, why) {
		t.Errorf("a push got %q", answer)
	}
	if took := time.Since(began); took < 2*time.Second || took > 20*time.Second {
		t.Errorf("it waited %s", took)
	}
	if answer := push(strings.Repeat("0", 40), ids[1]); answer != "taken, keeps: " {
		t.Errorf("a new branch, which needs no check, got %q", answer)
	}

	<-served.checking.busy
	if answer := push(ids[0], ids[1]); answer != "taken, keeps: refs%2Fheads%2Fmain" {
		t.Errorf("the next push got %q", answer)
	}
}
