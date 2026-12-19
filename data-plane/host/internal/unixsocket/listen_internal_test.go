package unixsocket

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBindsThroughASymlinkToTheDirectory(t *testing.T) {
	dir := filepath.Join(t.TempDir(), strings.Repeat("d", 150))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}

	listener, err := listenThroughSymlink(dir, "host.sock")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	listener.SetUnlinkOnClose(false)
	defer listener.Close()

	if info, err := os.Lstat(filepath.Join(dir, "host.sock")); err != nil || info.Mode()&os.ModeSocket == 0 {
		t.Errorf("no socket in the directory: %v", err)
	}
}

func TestTakesTheSymlinkUnderTmpWhenTheTemporaryDirectoryIsLong(t *testing.T) {
	t.Setenv("TMPDIR", "/"+strings.Repeat("t", 120))

	if dir := shortTempDir("host.sock"); dir != "/tmp" {
		t.Errorf("took %s", dir)
	}
}
