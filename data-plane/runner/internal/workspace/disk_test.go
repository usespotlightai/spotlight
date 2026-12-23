package workspace

import (
	"errors"
	"os"
	"syscall"
	"testing"
	"time"
)

func TestTheCheckOfAWorkingDiskLeavesTheWorkspaceAsItWas(t *testing.T) {
	w := &Workspace{Dir: t.TempDir()}
	changed := time.Date(2026, 6, 30, 12, 0, 0, 123456789, time.UTC)
	if err := os.Chtimes(w.Dir, changed, changed); err != nil {
		t.Fatal(err)
	}

	if err := w.DiskFailed(); err != nil {
		t.Errorf("failed with %v", err)
	}

	if info, err := os.Stat(w.Dir); err != nil || !info.ModTime().Equal(changed) {
		t.Errorf("the workspace changed at %v, %v", info.ModTime(), err)
	}
	if left, err := os.ReadDir(w.Dir); err != nil || len(left) != 0 {
		t.Errorf("left %v, %v", left, err)
	}
}

func TestAMissingWorkspaceIsNoFailedDisk(t *testing.T) {
	if err := (&Workspace{Dir: t.TempDir() + "/gone"}).DiskFailed(); err != nil {
		t.Errorf("failed with %v", err)
	}
}

// Set SPOTLIGHT_TEST_READ_ONLY_DIR to a folder on a read-only disk, such as a read-only mount of a container.
func TestAReadOnlyDiskFailed(t *testing.T) {
	dir := os.Getenv("SPOTLIGHT_TEST_READ_ONLY_DIR")
	if dir == "" {
		t.Skip("needs a read-only disk")
	}

	if err := (&Workspace{Dir: dir}).DiskFailed(); !errors.Is(err, syscall.EROFS) {
		t.Errorf("failed with %v", err)
	}
}
