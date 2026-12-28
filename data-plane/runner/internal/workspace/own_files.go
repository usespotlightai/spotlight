package workspace

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"

	"usespotlight.ai/data-plane/runner/internal/account"
)

const largestOwnFile = 4 << 20

// take reads one of Spotlight's own files in the workspace and removes it. It opens nothing outside the workspace,
// and waits for no pipe the agent put there.
func (w *Workspace) take(path string) ([]byte, error) {
	root, err := os.OpenRoot(w.Dir)
	if err != nil {
		return nil, err
	}
	defer root.Close()

	file, err := root.OpenFile(filepath.FromSlash(path), os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > largestOwnFile {
		return nil, fmt.Errorf("%s is no file of Spotlight", path)
	}
	raw, err := io.ReadAll(io.LimitReader(file, largestOwnFile))
	_ = root.Remove(filepath.FromSlash(path))
	return raw, err
}

// MakeRoom makes a folder in the workspace, with the folders it is in, and gives those it made to owner. The folder
// itself goes to owner also when it was there.
func (w *Workspace) MakeRoom(dir string, owner *account.User) error {
	if !filepath.IsLocal(dir) {
		return fmt.Errorf("%q escapes the workspace", dir)
	}
	dir = filepath.Clean(dir)
	root, err := os.OpenRoot(w.Dir)
	if err != nil {
		return fmt.Errorf("open workspace: %w", err)
	}
	defer root.Close()

	if err := parents(root, dir, owner); err != nil {
		return err
	}
	info, err := root.Stat(dir)
	if err != nil {
		return fmt.Errorf("look for %s: %w", dir, err)
	}
	if !info.IsDir() {
		return fmt.Errorf("%s is not a folder", dir)
	}
	if owner == nil {
		return nil
	}
	return root.Lchown(dir, int(owner.UID), int(owner.GID))
}

// ChownAll gives everything in the workspace to a user. A process of the agent can live meanwhile and swap a folder
// for a link, so each folder is opened below the one it is in, and a name is changed only within its open folder.
func (w *Workspace) ChownAll(uid, gid uint32) error {
	root, err := os.OpenRoot(w.Dir)
	if err != nil {
		return err
	}
	defer root.Close()
	if err := chownIn(root, ".", uid, gid); err != nil {
		return err
	}
	return chownBelow(root, uid, gid)
}

func chownBelow(dir *os.Root, uid, gid uint32) error {
	opened, err := dir.Open(".")
	if err != nil {
		return err
	}
	entries, err := opened.ReadDir(-1)
	_ = opened.Close()
	if err != nil {
		return err
	}

	for _, entry := range entries {
		name := entry.Name()
		if err := chownIn(dir, name, uid, gid); err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			return err
		}
		if !entry.IsDir() {
			continue
		}
		below, err := dir.OpenRoot(name)
		if err != nil {
			// It is gone, or no folder any more.
			if now, looked := dir.Lstat(name); looked != nil || !now.IsDir() {
				continue
			}
			return err
		}
		err = chownBelow(below, uid, gid)
		_ = below.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

func chownIn(dir *os.Root, name string, uid, gid uint32) error {
	info, err := dir.Lstat(name)
	if err != nil {
		return err
	}
	if owned, ok := info.Sys().(*syscall.Stat_t); ok && owned.Uid == uid && owned.Gid == gid {
		return nil
	}
	return dir.Lchown(name, int(uid), int(gid))
}
