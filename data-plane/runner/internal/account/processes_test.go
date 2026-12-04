package account

import (
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func process(t *testing.T, root, pid, state, uid string) {
	t.Helper()

	dir := filepath.Join(root, pid)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	status := "Name:\tnode\nState:\t" + state + " (running)\nUid:\t" + uid + "\t" + uid + "\t" + uid + "\t" + uid + "\n"
	if err := os.WriteFile(filepath.Join(dir, "status"), []byte(status), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestStopsEveryLiveProcessOfTheAgentAndNothingElse(t *testing.T) {
	root := t.TempDir()
	process(t, root, "1", "S", "0")
	process(t, root, "40", "S", "1000")
	process(t, root, "41", "R", "1000")
	process(t, root, "42", "Z", "1000")
	process(t, root, "43", "S", "1001")
	if err := os.MkdirAll(filepath.Join(root, "self"), 0o755); err != nil {
		t.Fatal(err)
	}

	var killed []int
	stopped, err := stopOwned(root, 1000, keepNone, func(pid int, signal syscall.Signal) error {
		if signal != syscall.SIGKILL {
			t.Errorf("sent %v to %d", signal, pid)
		}
		killed = append(killed, pid)
		return os.RemoveAll(filepath.Join(root, strconv.Itoa(pid)))
	}, 0)
	if err != nil {
		t.Fatal(err)
	}

	slices.Sort(killed)
	if stopped != 2 || !slices.Equal(killed, []int{40, 41}) {
		t.Errorf("stopped %d: %v", stopped, killed)
	}
}

func TestLeavesTheProcessesOfAnEditorRunning(t *testing.T) {
	root := t.TempDir()
	process(t, root, "40", "S", "1000")
	process(t, root, "41", "S", "1000")
	environ := "HOME=/home/agent\x00" + EditorSession + "\x00PATH=/usr/bin\x00"
	if err := os.WriteFile(filepath.Join(root, "41", "environ"), []byte(environ), 0o644); err != nil {
		t.Fatal(err)
	}

	var killed []int
	if _, err := stopOwned(root, 1000, keepNone, func(pid int, _ syscall.Signal) error {
		killed = append(killed, pid)
		return os.RemoveAll(filepath.Join(root, strconv.Itoa(pid)))
	}, 0); err != nil {
		t.Fatal(err)
	}

	if !slices.Equal(killed, []int{40}) {
		t.Errorf("stopped %v", killed)
	}
}

func keepNone(int) bool { return false }

func parent(t *testing.T, root, pid, ppid string) {
	t.Helper()

	stat := pid + " (node (dev)) S " + ppid + " 1 1 0 -1\n"
	if err := os.WriteFile(filepath.Join(root, pid, "stat"), []byte(stat), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestLeavesTheProcessesItKeepsRunning(t *testing.T) {
	root := t.TempDir()
	process(t, root, "40", "S", "1000")
	process(t, root, "41", "S", "1000")
	process(t, root, "42", "S", "1000")

	var killed []int
	if _, err := stopOwned(root, 1000, func(pid int) bool { return pid != 41 }, func(pid int, _ syscall.Signal) error {
		killed = append(killed, pid)
		return os.RemoveAll(filepath.Join(root, strconv.Itoa(pid)))
	}, 0); err != nil {
		t.Fatal(err)
	}

	if !slices.Equal(killed, []int{41}) {
		t.Errorf("stopped %v", killed)
	}
}

func TestAProcessDescendsFromItsParentsAndTheirParents(t *testing.T) {
	root := t.TempDir()
	for _, each := range [][2]string{{"30", "1"}, {"40", "30"}, {"41", "40"}, {"42", "41"}, {"50", "30"}} {
		process(t, root, each[0], "S", "1000")
		parent(t, root, each[0], each[1])
	}
	server := map[int]bool{40: true}

	for pid, want := range map[int]bool{40: true, 41: true, 42: true, 30: false, 50: false, 99: false} {
		if got := descendsFrom(root, pid, server); got != want {
			t.Errorf("descendsFrom(%d) = %v, want %v", pid, got, want)
		}
	}
}

func TestSaysWhenAProcessOutlivesEveryRound(t *testing.T) {
	root := t.TempDir()
	process(t, root, "40", "S", "1000")

	if _, err := stopOwned(root, 1000, keepNone, func(int, syscall.Signal) error { return nil }, 0); err == nil {
		t.Error("a process that never stopped went unreported")
	}
}

func TestNoSecretMayTakeTheNameOfAVariableTheAccountSets(t *testing.T) {
	t.Setenv("TERM", "dumb")
	t.Setenv("COLORTERM", "no")

	for _, entry := range Environment(nil, &User{Name: "agent", Home: "/home/agent", Shell: "/bin/agent-shell"}) {
		name, value, _ := strings.Cut(entry, "=")
		if inherited, ok := os.LookupEnv(name); ok && inherited == value {
			continue
		}
		if !protocol.IsRunnerVariable(name) {
			t.Errorf("the agent's account sets %s, which protocol.RunnerVariables does not list", name)
		}
	}
}

func TestAProcessHasItsParentsOfTheSameAccountAsAncestors(t *testing.T) {
	root := t.TempDir()
	for _, each := range [][3]string{{"20", "1", "1000"}, {"30", "20", "0"}, {"40", "30", "1000"}, {"41", "40", "1000"}, {"42", "41", "1000"}} {
		process(t, root, each[0], "S", each[2])
		parent(t, root, each[0], each[1])
	}

	if got := ancestorsOf(root, 42, 1000); !slices.Equal(got, []int{41, 40}) {
		t.Errorf("ancestors %v", got)
	}
}

func TestSaysWhetherAProcessHoldsASecretVariable(t *testing.T) {
	root := t.TempDir()
	process(t, root, "40", "S", "1000")
	environ := "HOME=/home/agent\x00STRIPE_KEY=sk_test\x00PATH=/usr/bin\x00"
	if err := os.WriteFile(filepath.Join(root, "40", "environ"), []byte(environ), 0o644); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		pid   int
		names []string
		want  bool
	}{
		{40, []string{"STRIPE_KEY"}, true},
		{40, []string{"STRIPE"}, false},
		{40, nil, false},
		{99, []string{"STRIPE_KEY"}, true},
	}
	for _, each := range cases {
		if got := holdsAnyVariable(root, each.pid, each.names); got != each.want {
			t.Errorf("holdsAnyVariable(%d, %v) = %v", each.pid, each.names, got)
		}
	}
}
