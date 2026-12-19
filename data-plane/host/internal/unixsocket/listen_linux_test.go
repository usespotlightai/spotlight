package unixsocket_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/host/internal/unixsocket"
)

func TestBindsThroughTheDirectorysDescriptorOnLinux(t *testing.T) {
	dir := filepath.Join(t.TempDir(), strings.Repeat("d", 150))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	// With no temporary directory to hold a symlink, only /proc/self/fd can name the directory.
	t.Setenv("TMPDIR", filepath.Join(t.TempDir(), "missing"))

	listener, err := unixsocket.Listen(filepath.Join(dir, "host.sock"))
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	_ = listener.Close()
}
