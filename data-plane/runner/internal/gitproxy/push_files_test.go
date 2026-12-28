package gitproxy_test

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/runner/internal/gitproxy"
)

type toldFiles struct {
	Ref, From, To  string
	Files          []string
	Adds, Complete bool
}

// asking is a control plane that wants the files of each branch against a base.
type asking struct {
	base  string
	asked []string
	keeps []bool
	told  []toldFiles
}

func (a *asking) answers(w http.ResponseWriter, r *http.Request) bool {
	switch {
	case strings.HasSuffix(r.URL.Path, "/run_1/api/push/wanted"):
		var question struct {
			Updates []struct {
				Ref, From, To string
				KeepsCommits  bool
			}
		}
		_ = json.NewDecoder(r.Body).Decode(&question)
		lists := []map[string]string{}
		for _, each := range question.Updates {
			a.asked = append(a.asked, each.Ref)
			a.keeps = append(a.keeps, each.KeepsCommits)
			if a.base != "" {
				lists = append(lists, map[string]string{"ref": each.Ref, "base": a.base})
			}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"lists": lists})
	case strings.HasSuffix(r.URL.Path, "/run_1/api/push/files"):
		var said struct{ Pushes []toldFiles }
		_ = json.NewDecoder(r.Body).Decode(&said)
		a.told = append(a.told, said.Pushes...)
	default:
		return false
	}
	if r.Header.Get("Authorization") != "Bearer runner-token" {
		a.asked = append(a.asked, "without the runner's token")
	}
	return true
}

func (h host) write(dir string, files ...string) string {
	h.t.Helper()
	for _, name := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(h.t.Name()+name), 0o644); err != nil {
			h.t.Fatal(err)
		}
	}
	gitIn(h.t, dir, "add", "--all")
	return h.commit(dir, "files "+strings.Join(files, " "))
}

func TestTellsWhichFilesAPushChanges(t *testing.T) {
	control := &asking{}
	h := hostedBehind(t, "sha1", control.answers)
	elsewhere := filepath.Join(t.TempDir(), "elsewhere")
	gitIn(t, h.space, "clone", "--quiet", h.origin, elsewhere)
	gitIn(t, elsewhere, "switch", "--quiet", "--create", "main")
	h.write(elsewhere, "start")
	gitIn(t, elsewhere, "push", "--quiet", "origin", "main")

	checkout := filepath.Join(h.space, "api")
	gitIn(t, h.space, "clone", "--quiet", h.remote, checkout)
	gitIn(t, checkout, "switch", "--quiet", "--create", "task")
	first := h.write(checkout, "one")
	gitIn(t, checkout, "push", "--quiet", h.origin, "task")

	// The base went on, and the checkout has not seen it.
	base := h.write(elsewhere, "theirs")
	gitIn(t, elsewhere, "push", "--quiet", "origin", "main")

	temporary := t.TempDir()
	t.Setenv("TMPDIR", temporary)
	pushed := func(to string) []toldFiles {
		t.Helper()
		control.asked, control.told = nil, nil
		if output, err := h.push(checkout, "origin", to+":refs/heads/task"); err != nil {
			t.Fatalf("push: %v: %s", err, output)
		}
		if !slices.Equal(control.asked, []string{"refs/heads/task"}) {
			t.Errorf("asked about %q", control.asked)
		}
		return control.told
	}

	second := h.write(checkout, "one", "two")
	control.base = base
	if got, want := pushed(second), []toldFiles{{"refs/heads/task", first, second, []string{"one", "two"}, true, true}}; !reflect.DeepEqual(got, want) {
		t.Errorf("told %+v, want %+v", got, want)
	}
	if err := os.WriteFile(filepath.Join(checkout, "two"), []byte("again"), 0o644); err != nil {
		t.Fatal(err)
	}
	third := h.write(checkout)
	if got, want := pushed(third), []toldFiles{{"refs/heads/task", second, third, []string{"one", "two"}, false, true}}; !reflect.DeepEqual(got, want) {
		t.Errorf("told %+v, want %+v", got, want)
	}

	// Fetching the base changed nothing in the checkout, and nothing of it stays.
	if known := gitIn(t, checkout, "cat-file", "--batch-all-objects", "--batch-check"); strings.Contains(known, base) {
		t.Error("the checkout got the base")
	}
	if left, _ := filepath.Glob(filepath.Join(temporary, "spotlight-*")); len(left) != 0 {
		t.Errorf("left %q", left)
	}

	// A base nobody has: the push goes on, and the control plane hears that the files are not known.
	fourth := h.write(checkout, "three")
	control.base = strings.Repeat("ab", 20)
	if got, want := pushed(fourth), []toldFiles{{"refs/heads/task", third, fourth, []string{}, false, false}}; !reflect.DeepEqual(got, want) {
		t.Errorf("told %+v, want %+v", got, want)
	}

	control.base = ""
	if got := pushed(h.write(checkout, "four")); got != nil {
		t.Errorf("told %+v, though no list was wanted", got)
	}
	if slices.Contains(control.keeps, false) {
		t.Errorf("said %v, though each push kept the commits of the branch", control.keeps)
	}

	control.keeps = nil
	gitIn(t, checkout, "reset", "--quiet", "--hard", second)
	if output, err := h.push(checkout, "--force", "origin", h.write(checkout, "other")+":refs/heads/task"); err == nil {
		t.Errorf("a push that drops commits got through: %s", output)
	}
	if !slices.Equal(control.keeps, []bool{false}) {
		t.Errorf("said %v of a push that drops commits", control.keeps)
	}
}

// Only the runner says that it lists files.
func TestTheAgentCannotSayThatTheRunnerListsFiles(t *testing.T) {
	var reached []string
	h := hostedBehind(t, "sha1", func(w http.ResponseWriter, r *http.Request) bool {
		reached = append(reached, r.Method+" "+r.URL.Path+" "+r.Header.Get(gitproxy.ListsFilesHeader))
		return true
	})
	for _, path := range []string{"/info/refs?service=git-receive-pack", "/info/refs?service=git-upload-pack"} {
		request, _ := http.NewRequest(http.MethodGet, h.remote+path, nil)
		request.Header.Set(gitproxy.ListsFilesHeader, "from the agent")
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		_ = response.Body.Close()
	}
	if want := []string{"GET /api/git/run_1/api/info/refs 1", "GET /api/git/run_1/api/info/refs "}; !slices.Equal(reached, want) {
		t.Errorf("reached %q, want %q", reached, want)
	}
}
