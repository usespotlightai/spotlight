package gitproxy

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/url"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

const (
	FastForwardsHeader = "Spotlight-Fast-Forwards"
	mostCommandBytes   = 1 << 20
)

var command = regexp.MustCompile(`^([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) (\S+)$`)

type update struct {
	from string
	to   string
	ref  string
}

// commands is what a push asks for, before its pack.
type commands struct {
	updates      []update
	capabilities []string
}

func readCommands(body io.Reader) (commands, []byte, error) {
	var read bytes.Buffer
	var push commands

	for {
		size := make([]byte, 4)
		if _, err := io.ReadFull(body, size); err != nil {
			return commands{}, read.Bytes(), fmt.Errorf("read a push command: %w", err)
		}
		read.Write(size)

		length, err := strconv.ParseUint(string(size), 16, 16)
		if err != nil {
			return commands{}, read.Bytes(), fmt.Errorf("read a push command: %q is not a length", size)
		}
		if length == 0 {
			return push, read.Bytes(), nil
		}
		if length < 4 || read.Len()+int(length) > mostCommandBytes {
			return commands{}, read.Bytes(), fmt.Errorf("read a push command: a length of %d is out of range", length)
		}

		line := make([]byte, length-4)
		if _, err := io.ReadFull(body, line); err != nil {
			return commands{}, read.Bytes(), fmt.Errorf("read a push command: %w", err)
		}
		read.Write(line)

		text, capabilities, _ := strings.Cut(string(line), "\x00")
		if strings.HasPrefix(text, "shallow ") {
			continue
		}
		matched := command.FindStringSubmatch(strings.TrimRight(text, "\n"))
		if matched == nil {
			return commands{}, read.Bytes(), fmt.Errorf("read a push command: %q is not one", text)
		}
		if len(push.updates) == 0 {
			push.capabilities = strings.Fields(capabilities)
		}
		push.updates = append(push.updates, update{from: matched[1], to: matched[2], ref: matched[3]})
	}
}

// fastForwards names the refs whose push keeps every commit they had. It fails only when the checkout holds an object
// that is not what its id names.
func (l limits) fastForwards(ctx context.Context, repository string, updates []update) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, l.time)
	defer cancel()

	var verified []string
	for _, each := range updates {
		if isNoObject(each.from) || isNoObject(each.to) {
			continue
		}
		keeps, err := l.contains(ctx, repository, each.from, each.to)
		if err != nil {
			return nil, err
		}
		if keeps {
			verified = append(verified, url.QueryEscape(each.ref))
		}
	}
	return verified, nil
}

func isNoObject(id string) bool {
	return strings.Trim(id, "0") == ""
}

func checkoutOf(workspace, path, prefix string) (string, bool) {
	relative := strings.TrimSuffix(strings.TrimPrefix(path, prefix), "/"+receivePack)
	relative = strings.TrimSuffix(relative, ".git")
	cleaned := filepath.Clean(filepath.FromSlash(relative))
	if workspace == "" || !filepath.IsLocal(cleaned) {
		return "", false
	}
	return filepath.Join(workspace, cleaned), true
}
