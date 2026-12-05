package ports

import (
	"bufio"
	"bytes"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"usespotlight.ai/data-plane/protocol"
)

const listen = "0A"

type Scanner struct {
	Root     string
	UID      uint32
	Excluded []netip.AddrPort
}

type socket struct {
	addr  netip.Addr
	port  int
	inode string
	v4    bool
}

type process struct {
	pid     int
	name    string
	command []string
	cwd     string
}

type Listener struct {
	Port protocol.SandboxPort
	PID  int
}

func (s Scanner) Scan() ([]protocol.SandboxPort, error) {
	listeners, err := s.Listeners()
	if err != nil {
		return nil, err
	}

	found := make([]protocol.SandboxPort, 0, len(listeners))
	for _, each := range listeners {
		found = append(found, each.Port)
	}
	return found, nil
}

func (s Scanner) Listeners() ([]Listener, error) {
	var sockets []socket
	for _, table := range []struct {
		name string
		v4   bool
	}{{"tcp", true}, {"tcp6", false}} {
		found, err := listening(filepath.Join(s.Root, "net", table.name), table.v4)
		if err != nil {
			return nil, err
		}
		sockets = append(sockets, found...)
	}
	if len(sockets) == 0 {
		return []Listener{}, nil
	}

	owners, err := s.owners()
	if err != nil {
		return nil, err
	}

	byPort := map[int]Listener{}
	fromV4 := map[int]bool{}
	for _, each := range sockets {
		owner, ok := owners[each.inode]
		if !ok || s.excluded(each) {
			continue
		}
		if _, seen := byPort[each.port]; seen && (fromV4[each.port] || !each.v4) {
			continue
		}
		byPort[each.port] = Listener{
			Port: protocol.SandboxPort{
				Port:    each.port,
				Address: each.addr.String(),
				Process: owner.name,
				Command: owner.command,
				Cwd:     owner.cwd,
			},
			PID: owner.pid,
		}
		fromV4[each.port] = each.v4
	}

	found := make([]Listener, 0, len(byPort))
	for _, each := range byPort {
		found = append(found, each)
	}
	slices.SortFunc(found, func(a, b Listener) int { return a.Port.Port - b.Port.Port })
	return found, nil
}

func (s Scanner) excluded(each socket) bool {
	for _, skip := range s.Excluded {
		if int(skip.Port()) != each.port {
			continue
		}
		if !skip.Addr().IsValid() || skip.Addr().IsUnspecified() || skip.Addr() == each.addr {
			return true
		}
	}
	return false
}

func listening(path string, v4 bool) ([]socket, error) {
	file, err := os.Open(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read listening sockets: %w", err)
	}
	defer file.Close()

	var found []socket
	lines := bufio.NewScanner(file)
	lines.Scan()
	for lines.Scan() {
		each, ok := parseLine(lines.Text(), v4)
		if ok {
			found = append(found, each)
		}
	}
	if err := lines.Err(); err != nil {
		return nil, fmt.Errorf("read listening sockets: %w", err)
	}
	return found, nil
}

func parseLine(line string, v4 bool) (socket, bool) {
	fields := strings.Fields(line)
	if len(fields) < 10 || fields[3] != listen || fields[9] == "0" {
		return socket{}, false
	}

	hostHex, portHex, ok := strings.Cut(fields[1], ":")
	if !ok {
		return socket{}, false
	}
	port, err := strconv.ParseUint(portHex, 16, 16)
	if err != nil || port == 0 {
		return socket{}, false
	}
	addr, ok := decodeAddr(hostHex)
	if !ok {
		return socket{}, false
	}

	return socket{addr: addr.Unmap(), port: int(port), inode: fields[9], v4: v4}, true
}

func decodeAddr(hexed string) (netip.Addr, bool) {
	raw, err := hex.DecodeString(hexed)
	if err != nil || (len(raw) != 4 && len(raw) != 16) {
		return netip.Addr{}, false
	}
	for word := 0; word < len(raw); word += 4 {
		slices.Reverse(raw[word : word+4])
	}
	return netip.AddrFromSlice(raw)
}

func (s Scanner) owners() (map[string]process, error) {
	entries, err := os.ReadDir(s.Root)
	if err != nil {
		return nil, fmt.Errorf("list processes: %w", err)
	}

	owners := map[string]process{}
	for _, entry := range entries {
		pid, err := strconv.Atoi(entry.Name())
		if err != nil || !entry.IsDir() {
			continue
		}
		dir := filepath.Join(s.Root, entry.Name())
		if uid, ok := uidOf(filepath.Join(dir, "status")); !ok || uid != s.UID || ofAnEditor(filepath.Join(dir, "environ")) {
			continue
		}

		inodes := socketsOf(filepath.Join(dir, "fd"))
		if len(inodes) == 0 {
			continue
		}
		owner := describe(dir)
		owner.pid = pid
		for _, inode := range inodes {
			if _, taken := owners[inode]; !taken {
				owners[inode] = owner
			}
		}
	}
	return owners, nil
}

func socketsOf(fdDir string) []string {
	fds, err := os.ReadDir(fdDir)
	if err != nil {
		return nil
	}

	var inodes []string
	for _, fd := range fds {
		target, err := os.Readlink(filepath.Join(fdDir, fd.Name()))
		if err != nil {
			continue
		}
		if inode, ok := strings.CutPrefix(target, "socket:["); ok {
			inodes = append(inodes, strings.TrimSuffix(inode, "]"))
		}
	}
	return inodes
}

func describe(dir string) process {
	var owner process
	if comm, err := os.ReadFile(filepath.Join(dir, "comm")); err == nil {
		owner.name = strings.TrimSpace(string(comm))
	}
	if cmdline, err := os.ReadFile(filepath.Join(dir, "cmdline")); err == nil {
		for _, part := range bytes.Split(bytes.TrimRight(cmdline, "\x00"), []byte{0}) {
			if len(part) > 0 {
				owner.command = append(owner.command, string(part))
			}
		}
	}
	if owner.command == nil {
		owner.command = []string{}
	}
	if cwd, err := os.Readlink(filepath.Join(dir, "cwd")); err == nil {
		owner.cwd = cwd
	}
	return owner
}

func uidOf(path string) (uint32, bool) {
	file, err := os.Open(path)
	if err != nil {
		return 0, false
	}
	defer file.Close()

	lines := bufio.NewScanner(file)
	for lines.Scan() {
		key, value, _ := strings.Cut(lines.Text(), ":")
		if key != "Uid" {
			continue
		}
		fields := strings.Fields(value)
		if len(fields) == 0 {
			return 0, false
		}
		uid, err := strconv.ParseUint(fields[0], 10, 32)
		return uint32(uid), err == nil
	}
	return 0, false
}

func ofAnEditor(path string) bool {
	environ, err := os.ReadFile(path)
	if err != nil {
		return false
	}
	marker := []byte(protocol.EditorSessionVar + "=1")
	return slices.ContainsFunc(bytes.Split(environ, []byte{0}), func(entry []byte) bool {
		return bytes.Equal(entry, marker)
	})
}
