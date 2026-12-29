package workspace

import (
	"os"
	"path/filepath"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
)

func outside(t *testing.T) (space *Workspace, private, file string) {
	t.Helper()
	space, private = &Workspace{Dir: t.TempDir()}, t.TempDir()
	file = filepath.Join(private, "file")
	if err := os.WriteFile(file, []byte(`{"next":"done","note":"of the runner"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	return space, private, file
}

func link(t *testing.T, to, at string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(at), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(to, at); err != nil {
		t.Fatal(err)
	}
}

func TestKeepsTheListOfLostTasksInTheWorkspace(t *testing.T) {
	space, _, file := outside(t)
	link(t, file, filepath.Join(space.Dir, LostBackgroundPath))
	before, _ := os.ReadFile(file)

	if err := space.KeepLostBackground([]LostTask{{Kind: "bash", Description: "x"}}); err != nil {
		t.Errorf("keep: %v", err)
	}
	if after, _ := os.ReadFile(file); string(after) != string(before) {
		t.Errorf("wrote %q outside the workspace", after)
	}
	if got := space.TakeLostBackground(); len(got) != 1 || got[0].Description != "x" {
		t.Errorf("took %+v", got)
	}
}

func TestReadsNoOutcomeFromOutsideTheWorkspace(t *testing.T) {
	space, _, file := outside(t)
	link(t, file, filepath.Join(space.Dir, HandoverPath))
	if got := space.TakeHandover(); got != nil {
		t.Errorf("read %+v from outside the workspace", got)
	}
}

func TestAPipeForAnOutcomeDoesNotHoldTheRunner(t *testing.T) {
	space, _, _ := outside(t)
	at := filepath.Join(space.Dir, HandoverPath)
	if err := os.MkdirAll(filepath.Dir(at), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Mkfifo(at, 0o644); err != nil {
		t.Fatal(err)
	}
	took := make(chan bool, 1)
	go func() { took <- space.TakeHandover() == nil }()
	select {
	case empty := <-took:
		if !empty {
			t.Error("read an outcome from a pipe")
		}
	case <-time.After(10 * time.Second):
		t.Fatal("waits for a pipe of the agent")
	}
}

func TestMakesTheStateFolderInTheWorkspace(t *testing.T) {
	space, private, _ := outside(t)
	link(t, private, filepath.Join(space.Dir, ".spotlight"))
	_, _ = space.State()
	if _, err := os.Stat(filepath.Join(private, "state")); err == nil {
		t.Error("made a folder outside the workspace")
	}
}

// A process of the agent can live while the workspace is handed over, and swap a folder for a link.
func TestHandsOverNothingOutsideTheWorkspace(t *testing.T) {
	if os.Getuid() != 0 {
		t.Skip("needs root")
	}
	space, private, file := outside(t)
	real, away := filepath.Join(space.Dir, "folder"), filepath.Join(space.Dir, "away")
	if err := os.Mkdir(real, 0o755); err != nil {
		t.Fatal(err)
	}

	var stop atomic.Bool
	done := make(chan struct{})
	go func() {
		defer close(done)
		for !stop.Load() {
			_ = os.Rename(real, away)
			_ = os.Symlink(private, real)
			_ = os.Remove(real)
			_ = os.Rename(away, real)
		}
	}()
	defer func() { stop.Store(true); <-done }()

	const agent = 2000
	for end, rounds := time.Now().Add(20*time.Second), 1; time.Now().Before(end); rounds++ {
		_ = space.ChownAll(agent, agent)
		info, err := os.Lstat(file)
		if err != nil {
			t.Fatal(err)
		}
		if info.Sys().(*syscall.Stat_t).Uid == agent {
			t.Fatalf("round %d gave a file of root to the agent", rounds)
		}
		_ = os.Lchown(space.Dir, 0, 0)
	}
}

// The folder can become a link between the look at it and the clearing of what is in it.
func TestClearsNothingBehindALink(t *testing.T) {
	space, private, file := outside(t)
	link(t, private, filepath.Join(space.Dir, "folder"))
	root, err := os.OpenRoot(space.Dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	for _, kept := range []string{"folder/other", "folder/file"} {
		if err := clearAt(root, "folder", []string{kept}); err == nil {
			t.Errorf("looked into a folder that leads outside, to keep %s", kept)
		}
	}
	if _, err := os.Stat(file); err != nil {
		t.Error("removed a file outside the workspace")
	}
}
