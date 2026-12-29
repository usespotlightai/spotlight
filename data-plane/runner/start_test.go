package runner

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/keptservers"
)

func keeping(t *testing.T, servers ...protocol.KeptServer) {
	t.Helper()

	path := filepath.Join(t.TempDir(), "kept.json")
	before := keptServersPath
	keptServersPath = path
	t.Cleanup(func() { keptServersPath = before })

	if _, err := (&keptservers.Store{Path: path}).Keep(servers); err != nil {
		t.Fatal(err)
	}
}

func kept(port int, cwd string, command ...string) protocol.KeptServer {
	return protocol.KeptServer{SandboxPort: protocol.SandboxPort{Port: port, Command: command, Cwd: cwd}}
}

func TestStartsAKeptServerAgainInItsFolder(t *testing.T) {
	folder := t.TempDir()
	keeping(t, kept(40123, folder, "sh", "-c", "pwd > started"))

	if started := startKept(40123, nil, "/"); !started.Started || started.Error != "" {
		t.Fatalf("started %+v", started)
	}

	deadline := time.Now().Add(5 * time.Second)
	for {
		written, err := os.ReadFile(filepath.Join(folder, "started"))
		if err == nil && len(written) > 0 {
			resolved, _ := filepath.EvalSymlinks(folder)
			if got := string(written[:len(written)-1]); got != folder && got != resolved {
				t.Errorf("started in %s", got)
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("the server never started")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestStartsNothingOnAPortItKeptNoServerFor(t *testing.T) {
	keeping(t, kept(40124, "/", "sleep", "60"))

	if started := startKept(40125, nil, "/"); started.Started || started.Error == "" {
		t.Errorf("started %+v", started)
	}
}

func TestSaysThatItHasNoCommandForAServerItTookOver(t *testing.T) {
	keeping(t)
	if _, err := (&keptservers.Store{Path: keptServersPath}).KeepEarlier([]protocol.KeptServer{kept(40127, "/")}); err != nil {
		t.Fatal(err)
	}

	if started := startKept(40127, nil, "/"); started.Started || !strings.Contains(started.Error, "no command") {
		t.Errorf("started %+v", started)
	}
}

func TestStartsNothingWhileTheServerStillListens(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	_, text, _ := net.SplitHostPort(listener.Addr().String())
	port, _ := strconv.Atoi(text)
	keeping(t, kept(port, "/", "sleep", "60"))

	if started := startKept(port, nil, "/"); started.Started || !started.Running {
		t.Errorf("started %+v", started)
	}
}

func TestStartsAServerOnceWhileItsFirstStartHasNotListenedYet(t *testing.T) {
	folder := t.TempDir()
	keeping(t, kept(40126, folder, "sh", "-c", "echo x >> starts; sleep 60"))

	first := startKept(40126, nil, "/")
	second := startKept(40126, nil, "/")
	if !first.Started || !second.Started || second.Error != "" {
		t.Fatalf("started %+v then %+v", first, second)
	}

	raw, err := os.ReadFile(startLockPath(40126))
	if err != nil {
		t.Fatal(err)
	}
	var pid int
	var since int64
	if _, err := fmt.Sscanf(string(raw), "%d %d", &pid, &since); err != nil {
		t.Fatalf("lock %q: %v", raw, err)
	}
	t.Cleanup(func() { _ = syscall.Kill(pid, syscall.SIGKILL) })

	time.Sleep(200 * time.Millisecond)
	if written, _ := os.ReadFile(filepath.Join(folder, "starts")); string(written) != "x\n" {
		t.Errorf("started %q times", written)
	}
}

func TestStartsAgainOnceTheFirstStartIsAMinuteOld(t *testing.T) {
	folder := t.TempDir()
	keeping(t, kept(40127, folder, "sh", "-c", "echo x >> starts; sleep 60"))

	first := startKept(40127, nil, "/")
	before := now
	now = func() time.Time { return time.Now().Add(startingLimit) }
	t.Cleanup(func() { now = before })
	second := startKept(40127, nil, "/")
	if !first.Started || !second.Started {
		t.Fatalf("started %+v then %+v", first, second)
	}
	t.Cleanup(func() { _ = exec.Command("pkill", "-f", "echo x >> starts; sleep 60").Run() })

	time.Sleep(200 * time.Millisecond)
	if written, _ := os.ReadFile(filepath.Join(folder, "starts")); string(written) != "x\nx\n" {
		t.Errorf("started %q times", written)
	}
}
