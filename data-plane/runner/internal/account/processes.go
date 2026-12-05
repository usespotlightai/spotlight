package account

import (
	"bufio"
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"usespotlight.ai/data-plane/protocol"
)

// Do not stop the processes of a person's editor between runs.
const EditorSession = protocol.EditorSessionVar + "=1"

const (
	procRoot   = "/proc"
	stopRounds = 5
	stopPause  = 100 * time.Millisecond
)

func (u *User) StopProcesses(keep func(pid int) bool) (int, error) {
	if u == nil {
		return 0, nil
	}
	return stopOwned(procRoot, u.UID, keep, syscall.Kill, stopPause)
}

func stopOwned(
	root string, uid uint32, keep func(pid int) bool, kill func(int, syscall.Signal) error, pause time.Duration,
) (int, error) {
	stopped := 0

	for range stopRounds {
		pids, err := ownedBy(root, uid, keep)
		if err != nil {
			return stopped, err
		}
		if len(pids) == 0 {
			return stopped, nil
		}

		for _, pid := range pids {
			if err := kill(pid, syscall.SIGKILL); err == nil {
				stopped++
			}
		}
		time.Sleep(pause)
	}

	left, err := ownedBy(root, uid, keep)
	if err != nil {
		return stopped, err
	}
	if len(left) > 0 {
		return stopped, fmt.Errorf("%d processes of uid %d did not stop: %v", len(left), uid, left)
	}

	return stopped, nil
}

func ownedBy(root string, uid uint32, keep func(pid int) bool) ([]int, error) {
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil, fmt.Errorf("list processes: %w", err)
	}

	var owned []int
	for _, entry := range entries {
		pid, err := strconv.Atoi(entry.Name())
		if err != nil || !entry.IsDir() {
			continue
		}

		live, ownerUID, ok := statusOf(filepath.Join(root, entry.Name(), "status"))
		if ok && live && ownerUID == uid && !ofAnEditor(filepath.Join(root, entry.Name(), "environ")) && !keep(pid) {
			owned = append(owned, pid)
		}
	}

	return owned, nil
}

func ofAnEditor(path string) bool {
	environ, err := os.ReadFile(path)
	if err != nil {
		return false
	}

	for _, entry := range bytes.Split(environ, []byte{0}) {
		if string(entry) == EditorSession {
			return true
		}
	}
	return false
}

func statusOf(path string) (live bool, uid uint32, ok bool) {
	file, err := os.Open(path)
	if err != nil {
		return false, 0, false
	}
	defer file.Close()

	live, found := true, false
	lines := bufio.NewScanner(file)
	for lines.Scan() {
		key, value, _ := strings.Cut(lines.Text(), ":")
		fields := strings.Fields(value)
		switch {
		case key == "State" && len(fields) > 0:
			live = fields[0] != "Z" && fields[0] != "X"
		case key == "Uid" && len(fields) > 0:
			parsed, err := strconv.ParseUint(fields[0], 10, 32)
			if err != nil {
				return false, 0, false
			}
			uid, found = uint32(parsed), true
		}
	}

	return live, uid, found
}

func DescendsFrom(pid int, ancestors map[int]bool) bool {
	return descendsFrom(procRoot, pid, ancestors)
}

func (u *User) AncestorsOf(pid int) []int {
	if u == nil {
		return nil
	}
	return ancestorsOf(procRoot, pid, u.UID)
}

func ancestorsOf(root string, pid int, uid uint32) []int {
	var found []int
	for range maxDepth {
		parent, ok := parentOf(root, pid)
		if !ok || parent <= 1 {
			return found
		}
		if _, owner, known := statusOf(filepath.Join(root, strconv.Itoa(parent), "status")); !known || owner != uid {
			return found
		}
		found = append(found, parent)
		pid = parent
	}
	return found
}

func HoldsAnyVariable(pid int, names []string) bool {
	return holdsAnyVariable(procRoot, pid, names)
}

func holdsAnyVariable(root string, pid int, names []string) bool {
	if len(names) == 0 {
		return false
	}
	environ, err := os.ReadFile(filepath.Join(root, strconv.Itoa(pid), "environ"))
	if err != nil {
		return true
	}
	for entry := range bytes.SplitSeq(environ, []byte{0}) {
		name, _, _ := bytes.Cut(entry, []byte("="))
		if slices.Contains(names, string(name)) {
			return true
		}
	}
	return false
}

const maxDepth = 64

func descendsFrom(root string, pid int, ancestors map[int]bool) bool {
	for range maxDepth {
		if ancestors[pid] {
			return true
		}
		parent, ok := parentOf(root, pid)
		if !ok || parent <= 1 {
			return false
		}
		pid = parent
	}
	return false
}

func parentOf(root string, pid int) (int, bool) {
	stat, err := os.ReadFile(filepath.Join(root, strconv.Itoa(pid), "stat"))
	if err != nil {
		return 0, false
	}
	end := bytes.LastIndexByte(stat, ')')
	if end < 0 {
		return 0, false
	}
	fields := strings.Fields(string(stat[end+1:]))
	if len(fields) < 2 {
		return 0, false
	}
	parent, err := strconv.Atoi(fields[1])
	return parent, err == nil
}
