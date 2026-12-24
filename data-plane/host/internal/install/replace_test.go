package install

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"testing/iotest"
)

// only checks that a directory holds the named files and nothing else, such as a file half written.
func only(t *testing.T, dir string, names ...string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var found []string
	for _, entry := range entries {
		found = append(found, entry.Name())
	}
	if strings.Join(found, " ") != strings.Join(names, " ") {
		t.Errorf("%s holds %q", dir, found)
	}
}

func holds(t *testing.T, path, want string) {
	t.Helper()
	if got, err := os.ReadFile(path); err != nil || string(got) != want {
		t.Errorf("%s holds %q, %v", path, got, err)
	}
}

func old(t *testing.T, mode os.FileMode) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "unit")
	if err := os.WriteFile(path, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, mode); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestAWriteThatFailsLeavesTheOldFileWhole(t *testing.T) {
	path := old(t, 0o644)
	full := errors.New("no space left")

	if err := replace(path, io.MultiReader(strings.NewReader("half of the n"), iotest.ErrReader(full))); !errors.Is(err, full) {
		t.Errorf("answered %v", err)
	}
	holds(t, path, "old")
	only(t, filepath.Dir(path), "unit")
}

func TestReplacesAFileWithItsModeAndOwner(t *testing.T) {
	for _, mode := range []os.FileMode{0o600, 0o664} {
		path := old(t, mode)
		before, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		user, group := os.Getuid(), int(before.Sys().(*syscall.Stat_t).Gid)
		if user == 0 {
			user, group = 1234, 1234
			if err := os.Chown(path, user, group); err != nil {
				t.Fatal(err)
			}
		} else {
			// Only root can give a file to another user, so another group of this user has to do.
			groups, _ := os.Getgroups()
			for _, each := range groups {
				if each != group && os.Chown(path, -1, each) == nil {
					group = each
					break
				}
			}
		}

		if err := write(path, "new"); err != nil {
			t.Fatal(err)
		}
		holds(t, path, "new")
		only(t, filepath.Dir(path), "unit")
		after, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		owner := after.Sys().(*syscall.Stat_t)
		if after.Mode() != mode || int(owner.Gid) != group || int(owner.Uid) != user {
			t.Errorf("%s of %d:%d instead of %s of %d:%d", after.Mode(), owner.Uid, owner.Gid, mode, user, group)
		}
		if os.SameFile(before, after) {
			t.Error("wrote into the old file, which a crash can leave half written")
		}
	}
}

func TestWritesTheFileThatALinkNames(t *testing.T) {
	path := old(t, 0o644)
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(path, link); err != nil {
		t.Fatal(err)
	}

	if err := write(link, "new"); err != nil {
		t.Fatal(err)
	}
	holds(t, path, "new")
	if named, err := os.Readlink(link); err != nil || named != path {
		t.Errorf("the link names %q, %v", named, err)
	}
	only(t, filepath.Dir(path), "unit")
	only(t, filepath.Dir(link), "link")
}

func TestRefusesALinkThatNamesNoFile(t *testing.T) {
	// systemctl mask links a unit to /dev/null.
	for _, target := range []string{t.TempDir(), "/dev/null", filepath.Join(t.TempDir(), "gone")} {
		link := filepath.Join(t.TempDir(), "link")
		if err := os.Symlink(target, link); err != nil {
			t.Fatal(err)
		}
		if err := write(link, "new"); err == nil {
			t.Errorf("%s: said nothing", target)
		}
		only(t, filepath.Dir(link), "link")
	}
}

func TestWritesANewFileThatEveryoneCanRead(t *testing.T) {
	path := filepath.Join(t.TempDir(), "user", "unit")
	if err := write(path, "new"); err != nil {
		t.Fatal(err)
	}
	holds(t, path, "new")
	if info, err := os.Stat(path); err != nil || info.Mode() != 0o644 {
		t.Errorf("%v, %v", info, err)
	}
}
