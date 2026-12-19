//go:build !linux

package unixsocket

import "net"

// maxPath is the shortest sun_path of the other systems Spotlight runs on, with its closing NUL.
const maxPath = 104

func listenThroughShortDir(dir, name string) (*net.UnixListener, error) {
	return listenThroughSymlink(dir, name)
}
