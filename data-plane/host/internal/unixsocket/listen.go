// Package unixsocket listens on a Unix socket at any path. The kernel takes a socket path of at most about 100 bytes,
// so a socket deep in a long state directory is bound through a short name for its directory.
package unixsocket

import (
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"sync"
	"syscall"
)

// Listen listens on a Unix socket at path, however long the path is. Closing the listener removes the socket.
func Listen(path string) (net.Listener, error) {
	if len(path) < maxPath {
		listener, err := net.Listen("unix", path)
		if err != nil {
			return nil, bindError(path, err)
		}
		return listener, nil
	}

	listener, err := listenThroughShortDir(filepath.Dir(path), filepath.Base(path))
	if err != nil {
		return nil, err
	}
	// The short name stops naming the directory once bound, so the listener removes the socket by its real path.
	listener.SetUnlinkOnClose(false)
	return &removing{UnixListener: listener, addr: &net.UnixAddr{Name: path, Net: "unix"}}, nil
}

// removing is a listener bound through a short name, which reports and removes the socket by its real path.
type removing struct {
	*net.UnixListener
	addr   *net.UnixAddr
	closed sync.Once
	err    error
}

func (r *removing) Addr() net.Addr { return r.addr }

// Close closes the listener and removes its socket once, so a later Close leaves a socket bound at the path since.
func (r *removing) Close() error {
	r.closed.Do(func() {
		r.err = r.UnixListener.Close()
		if removed := os.Remove(r.addr.Name); removed != nil && !errors.Is(removed, os.ErrNotExist) && r.err == nil {
			r.err = removed
		}
	})
	return r.err
}

// listenThroughSymlink binds the socket through a symlink to dir in a fresh temporary directory, which it removes once bound.
func listenThroughSymlink(dir, name string) (*net.UnixListener, error) {
	path := filepath.Join(dir, name)
	short, err := os.MkdirTemp(shortTempDir(name), "spotlight-")
	if err != nil {
		return nil, bindError(path, err)
	}
	defer func() { _ = os.RemoveAll(short) }()

	link := filepath.Join(short, "d")
	if err := os.Symlink(dir, link); err != nil {
		return nil, bindError(path, err)
	}
	return listenAt(filepath.Join(link, name), path)
}

// shortTempDir is the temporary directory, or /tmp when a socket under it would still be too long.
func shortTempDir(name string) string {
	dir := os.TempDir()
	// MkdirTemp adds a separator and up to 20 bytes to the pattern, and the symlink "/d/" before name.
	if len(dir)+len("/spotlight-")+20+len("/d/")+len(name) >= maxPath {
		return "/tmp"
	}
	return dir
}

func listenAt(bind, path string) (*net.UnixListener, error) {
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: bind, Net: "unix"})
	if err != nil {
		return nil, bindError(path, err)
	}
	return listener, nil
}

// bindError names the socket's real path once, and keeps the system's error for errors.Is.
func bindError(path string, err error) error {
	var errno syscall.Errno
	if errors.As(err, &errno) {
		err = errno
	}
	return fmt.Errorf("bind %s: %w", path, err)
}
