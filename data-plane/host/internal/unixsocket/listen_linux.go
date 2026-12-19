package unixsocket

import (
	"fmt"
	"net"
	"path/filepath"
	"strconv"

	"golang.org/x/sys/unix"
)

// maxPath is the length of sun_path on Linux, with its closing NUL.
const maxPath = 108

// listenThroughShortDir binds the socket through /proc/self/fd/<fd of dir>, which names dir in a few bytes.
func listenThroughShortDir(dir, name string) (*net.UnixListener, error) {
	fd, err := unix.Open(dir, unix.O_PATH|unix.O_DIRECTORY|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, fmt.Errorf("listen on %s: %w", filepath.Join(dir, name), err)
	}
	defer func() { _ = unix.Close(fd) }()

	listener, err := listenAt("/proc/self/fd/"+strconv.Itoa(fd)+"/"+name, filepath.Join(dir, name))
	if err != nil {
		// A host without /proc still binds, through a symlink.
		return listenThroughSymlink(dir, name)
	}
	return listener, nil
}
