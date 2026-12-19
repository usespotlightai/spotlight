// Package unixsocket listens on a Unix socket at any path. The kernel takes a socket path of at most about 100 bytes,
// so a socket deep in a long state directory is bound through a short name for its directory.
package unixsocket

import (
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
)

// Listen listens on a Unix socket at path, however long the path is. Closing the listener removes the socket.
func Listen(path string) (net.Listener, error) {
	if len(path) < maxPath {
		return net.Listen("unix", path)
	}

	listener, err := listenThroughShortDir(filepath.Dir(path), filepath.Base(path))
	if err != nil {
		return nil, err
	}
	// The short name stops naming the directory once bound, so the listener removes the socket by its real path.
	listener.SetUnlinkOnClose(false)
	return &removing{UnixListener: listener, path: path}, nil
}

type removing struct {
	*net.UnixListener
	path string
}

func (r *removing) Close() error {
	err := r.UnixListener.Close()
	if removed := os.Remove(r.path); removed != nil && !errors.Is(removed, os.ErrNotExist) && err == nil {
		err = removed
	}
	return err
}

// listenThroughSymlink binds the socket through a symlink to dir in a fresh temporary directory, which it removes once bound.
func listenThroughSymlink(dir, name string) (*net.UnixListener, error) {
	short, err := os.MkdirTemp("", "spotlight-")
	if err != nil {
		return nil, fmt.Errorf("listen on %s: %w", filepath.Join(dir, name), err)
	}
	defer func() { _ = os.RemoveAll(short) }()

	link := filepath.Join(short, "d")
	if err := os.Symlink(dir, link); err != nil {
		return nil, fmt.Errorf("listen on %s: %w", filepath.Join(dir, name), err)
	}
	return listenAt(filepath.Join(link, name), filepath.Join(dir, name))
}

func listenAt(bind, path string) (*net.UnixListener, error) {
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: bind, Net: "unix"})
	if err != nil {
		return nil, fmt.Errorf("listen on %s: %w", path, err)
	}
	return listener, nil
}
