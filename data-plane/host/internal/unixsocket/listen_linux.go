package unixsocket

import (
	"errors"
	"net"
	"path/filepath"
	"strconv"
	"syscall"

	"golang.org/x/sys/unix"
)

// maxPath is the length of sun_path on Linux, with its closing NUL.
const maxPath = 108

// listenThroughShortDir binds the socket through /proc/self/fd/<fd of dir>, which names dir in a few bytes.
func listenThroughShortDir(dir, name string) (*net.UnixListener, error) {
	fd, err := unix.Open(dir, unix.O_PATH|unix.O_DIRECTORY|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, bindError(filepath.Join(dir, name), err)
	}
	defer func() { _ = unix.Close(fd) }()

	listener, err := listenAt("/proc/self/fd/"+strconv.Itoa(fd)+"/"+name, filepath.Join(dir, name))
	if errors.Is(err, syscall.ENOENT) {
		// The directory is open, so only a host without /proc lacks the name: bind through a symlink instead.
		return listenThroughSymlink(dir, name)
	}
	return listener, err
}
