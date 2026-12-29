package gitproxy

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/url"
	"path/filepath"
	"regexp"
	"slices"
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

// oneAtATime checks one push of a run after the other. The runner holds up to a whole list of commits, or a whole commit,
// while it checks one, so an agent that pushes many times at once would fill its memory.
type oneAtATime struct{ busy chan struct{} }

func newOneAtATime() oneAtATime {
	return oneAtATime{busy: make(chan struct{}, 1)}
}

// fastForwards waits for its turn. The time it waits counts as time of the check; it is errBusy when no turn came.
func (o oneAtATime) fastForwards(ctx context.Context, l limits, repository checkout, updates []update) ([]string, error) {
	if !slices.ContainsFunc(updates, update.changes) {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(ctx, l.time)
	defer cancel()

	over, inTime := o.turn(ctx)
	defer over()
	if !inTime {
		return nil, errBusy
	}
	return l.fastForwards(ctx, repository, updates)
}

// turn waits until nothing else is read for the run. The caller always ends it, also when the time was over first.
func (o oneAtATime) turn(ctx context.Context) (over func(), inTime bool) {
	select {
	case o.busy <- struct{}{}:
		return func() { <-o.busy }, ctx.Err() == nil
	case <-ctx.Done():
		return func() {}, false
	}
}

// fastForwards names the refs whose push keeps every commit they had. It fails only when the checkout holds an object
// that is not what its id names.
func (l limits) fastForwards(ctx context.Context, repository checkout, updates []update) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, l.time)
	defer cancel()

	var verified []string
	for _, each := range updates {
		if !each.changes() {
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

// changes says whether the push moves a branch, and neither makes nor deletes it.
func (u update) changes() bool {
	return !isNoObject(u.from) && !isNoObject(u.to)
}

func isNoObject(id string) bool {
	return strings.Trim(id, "0") == ""
}

func checkoutOf(workspace, repository string) (string, bool) {
	cleaned := filepath.Clean(filepath.FromSlash(repository))
	if workspace == "" || !filepath.IsLocal(cleaned) {
		return "", false
	}
	return filepath.Join(workspace, cleaned), true
}
