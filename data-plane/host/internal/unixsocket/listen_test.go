package unixsocket_test

import (
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/host/internal/unixsocket"
)

// dial reaches the socket at path through a short symlink to its directory, as a client of a long path must.
func dial(t *testing.T, path string) net.Conn {
	t.Helper()
	short, err := os.MkdirTemp("", "dial")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(short) })
	link := filepath.Join(short, "d")
	if err := os.Symlink(filepath.Dir(path), link); err != nil {
		t.Fatal(err)
	}
	conn, err := net.Dial("unix", filepath.Join(link, filepath.Base(path)))
	if err != nil {
		t.Fatalf("dial the socket: %v", err)
	}
	return conn
}

func TestListensAtAnyPathLength(t *testing.T) {
	short, err := os.MkdirTemp("", "us")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(short) })

	for name, dir := range map[string]string{
		"a short path": short,
		"a long path":  filepath.Join(t.TempDir(), strings.Repeat("state", 20), "working-copies", "runner_0123456789abcdef0123456789abcd", "socket"),
	} {
		t.Run(name, func(t *testing.T) {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(dir, "host.sock")

			listener, err := unixsocket.Listen(path)
			if err != nil {
				t.Fatalf("listen on a %d-byte path: %v", len(path), err)
			}
			if info, err := os.Lstat(path); err != nil || info.Mode()&os.ModeSocket == 0 {
				t.Fatalf("no socket at %s: %v", path, err)
			}

			accepted := make(chan error, 1)
			go func() {
				conn, err := listener.Accept()
				if err == nil {
					_, err = conn.Write([]byte("ok"))
					_ = conn.Close()
				}
				accepted <- err
			}()
			conn := dial(t, path)
			answer := make([]byte, 2)
			if _, err := conn.Read(answer); err != nil || string(answer) != "ok" {
				t.Errorf("read %q: %v", answer, err)
			}
			_ = conn.Close()
			if err := <-accepted; err != nil {
				t.Errorf("accept: %v", err)
			}

			if err := listener.Close(); err != nil {
				t.Errorf("close: %v", err)
			}
			if _, err := os.Lstat(path); !os.IsNotExist(err) {
				t.Errorf("the socket outlived its listener: %v", err)
			}
		})
	}
}

func TestLeavesNoShortNameBehind(t *testing.T) {
	dir := filepath.Join(t.TempDir(), strings.Repeat("d", 150))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	temp, err := os.MkdirTemp("", "t")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(temp) })
	t.Setenv("TMPDIR", temp)

	listener, err := unixsocket.Listen(filepath.Join(dir, "host.sock"))
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()

	if left, _ := os.ReadDir(temp); len(left) != 0 {
		t.Errorf("left %d temporary names", len(left))
	}
}

func TestReportsTheRealPath(t *testing.T) {
	path := filepath.Join(t.TempDir(), strings.Repeat("d", 150), "host.sock")
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}

	listener, err := unixsocket.Listen(path)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()

	if got := listener.Addr().String(); got != path {
		t.Errorf("reports the address %s", got)
	}
}

func TestClosesOnceAndLeavesTheSocketBoundAfter(t *testing.T) {
	path := filepath.Join(t.TempDir(), strings.Repeat("d", 150), "host.sock")
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}

	first, err := unixsocket.Listen(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}
	// The host that takes the sandbox over binds the path again.
	second, err := unixsocket.Listen(path)
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()

	_ = first.Close()
	if _, err := os.Lstat(path); err != nil {
		t.Errorf("a second close removed the socket bound since: %v", err)
	}
}

func TestNamesTheRealPathOnceWhenItCannotBind(t *testing.T) {
	path := filepath.Join(t.TempDir(), strings.Repeat("d", 150), "missing", "host.sock")
	if err := os.MkdirAll(filepath.Dir(filepath.Dir(path)), 0o755); err != nil {
		t.Fatal(err)
	}

	_, err := unixsocket.Listen(path)

	if err == nil || !strings.HasPrefix(err.Error(), "bind "+filepath.Dir(path)) || strings.Count(err.Error(), "host.sock") > 1 ||
		strings.Contains(err.Error(), "/proc/") || strings.Contains(err.Error(), "spotlight-") {
		t.Errorf("said %v", err)
	}
}
