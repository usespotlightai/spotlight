package gitproxy

import (
	"bytes"
	"container/heap"
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
)

// listLimits caps what listing the files of a branch reads.
type listLimits struct {
	commits int
	trees   int
	object  int
	files   int
}

var changeLimits = listLimits{commits: 100_000, trees: 20_000, object: 64 << 20, files: 100_000}

var errTooMuch = errors.New("there is more to read than the runner reads for one push")

// changes lists the files a branch changes against its base, as a pull request shows them, without looking for renames.
// It reads only objects it hashes, and finds itself where the branch left the base: a git that runs as the agent could
// name an older commit, against which a file that was turned back shows no change.
type changes struct {
	objects *trueObjects
	limits  listLimits
	commits map[string]commitRead
	read    int
}

type commitRead struct {
	tree    string
	parents []string
	time    int64
}

func changesIn(ctx context.Context, repository checkout, within listLimits) (*changes, error) {
	objects, err := openObjects(ctx, repository)
	if err != nil {
		return nil, err
	}
	return &changes{objects: objects, limits: within, commits: map[string]commitRead{}}, nil
}

func (c *changes) close() { c.objects.close() }

func (c *changes) object(id, kind string) ([]byte, error) {
	c.objects.ask(id)
	return c.objects.next(id, kind, c.limits.object)
}

// files names, in order, what the branch at head changes against the base. Only a branch that left the base at one
// commit has a clear answer. One that left it in several places counts against each of them, and one that shares no
// history with it has only new files, but another reader could answer otherwise.
func (c *changes) files(base, head string) (names []string, clear bool, err error) {
	left, err := c.leftAt(base, head)
	if err != nil {
		return nil, false, err
	}
	tip, err := c.commit(head)
	if err != nil {
		return nil, false, err
	}

	changed := map[string]bool{}
	if len(left) == 0 {
		// The two share no history, so each file of the branch is new.
		err = c.compare("", "", tip.tree, changed)
	}
	for _, id := range left {
		if err != nil {
			break
		}
		var from commitRead
		if from, err = c.commit(id); err == nil {
			err = c.compare("", from.tree, tip.tree, changed)
		}
	}
	if err != nil {
		return nil, false, err
	}

	names = make([]string, 0, len(changed))
	for name := range changed {
		names = append(names, name)
	}
	slices.Sort(names)
	return names, len(left) == 1, nil
}

func (c *changes) commit(id string) (commitRead, error) {
	if known, ok := c.commits[id]; ok {
		return known, nil
	}
	if len(c.commits) >= c.limits.commits {
		return commitRead{}, errTooMuch
	}
	content, err := c.object(id, "commit")
	if err != nil {
		return commitRead{}, err
	}
	first, _, _ := bytes.Cut(content, []byte("\n"))
	tree, ok := bytes.CutPrefix(first, []byte("tree "))
	if !ok || len(tree) != len(id) {
		return commitRead{}, fmt.Errorf("read %s: it names no tree", id)
	}
	read := commitRead{tree: string(tree), parents: parentsIn(content), time: timeOf(content)}
	c.commits[id] = read
	return read, nil
}

// timeOf is when a commit says it was made. It only orders the reading: a false time costs reading, not truth.
func timeOf(commit []byte) int64 {
	header, _, _ := bytes.Cut(commit, []byte("\n\n"))
	for line := range bytes.Lines(header) {
		if committer, ok := bytes.CutPrefix(line, []byte("committer ")); ok {
			fields := strings.Fields(string(committer[bytes.LastIndexByte(committer, '>')+1:]))
			if len(fields) > 0 {
				at, _ := strconv.ParseInt(fields[0], 10, 64)
				return at
			}
		}
	}
	return 0
}

const (
	ofBase = 1 << iota
	ofHead
	// older marks what lies behind a commit both have.
	older
)

// leftAt finds the last commits that base and head share: those both have, and that lie behind no other such commit.
func (c *changes) leftAt(base, head string) ([]string, error) {
	marks := map[string]int{}
	waiting := &queue{}
	add := func(id string, mark int) error {
		if marks[id]|mark == marks[id] {
			return nil
		}
		marks[id] |= mark
		read, err := c.commit(id)
		if err != nil {
			return err
		}
		heap.Push(waiting, queued{id: id, time: read.time})
		return nil
	}
	if err := errors.Join(add(base, ofBase), add(head, ofHead)); err != nil {
		return nil, err
	}

	step := func() error {
		at := heap.Pop(waiting).(queued).id
		mark := marks[at]
		if mark&(ofBase|ofHead) == ofBase|ofHead {
			mark |= older
		}
		for _, parent := range c.commits[at].parents {
			if err := add(parent, mark); err != nil {
				return err
			}
		}
		return nil
	}
	// Nothing new is found once only what lies behind a shared commit is left. Marks that arrive late, as with false
	// times, put a commit back in the queue.
	for waiting.holds(func(id string) bool { return marks[id]&older == 0 }) {
		if err := step(); err != nil {
			return nil, err
		}
	}
	// With false times, one of several can still lie behind another. One too many only makes the list longer, so what
	// is known counts when there is too much to read.
	var shared []string
	for id, mark := range marks {
		if mark == ofBase|ofHead {
			shared = append(shared, id)
		}
	}
	behind := func(id string) bool { return marks[id]&older != 0 }
	for waiting.Len() > 0 && len(shared) > 1 {
		if err := step(); errors.Is(err, errTooMuch) {
			break
		} else if err != nil {
			return nil, err
		}
		shared = slices.DeleteFunc(shared, behind)
	}
	slices.Sort(shared)
	return shared, nil
}

type queued struct {
	id   string
	time int64
}

// queue gives the latest commit first.
type queue []queued

func (q queue) Len() int           { return len(q) }
func (q queue) Less(i, j int) bool { return q[i].time > q[j].time }
func (q queue) Swap(i, j int)      { q[i], q[j] = q[j], q[i] }
func (q *queue) Push(each any)     { *q = append(*q, each.(queued)) }
func (q *queue) Pop() any {
	last := (*q)[len(*q)-1]
	*q = (*q)[:len(*q)-1]
	return last
}

func (q queue) holds(wanted func(id string) bool) bool {
	return slices.ContainsFunc(q, func(each queued) bool { return wanted(each.id) })
}

const folderMode = "40000"

type entry struct {
	mode string
	id   string
}

// compare adds each file that differs between two trees. An empty id is a tree without files.
func (c *changes) compare(within, from, to string, changed map[string]bool) error {
	if from == to {
		return nil
	}
	old, err := c.tree(from)
	if err != nil {
		return err
	}
	now, err := c.tree(to)
	if err != nil {
		return err
	}

	names := map[string]bool{}
	for name := range old {
		names[name] = true
	}
	for name := range now {
		names[name] = true
	}
	for name := range names {
		before, after := old[name], now[name]
		if before == after {
			continue
		}
		var folderBefore, folderAfter string
		if before.mode == folderMode {
			folderBefore = before.id
		}
		if after.mode == folderMode {
			folderAfter = after.id
		}
		if folderBefore != "" || folderAfter != "" {
			if err := c.compare(within+name+"/", folderBefore, folderAfter, changed); err != nil {
				return err
			}
		}
		// A file that takes the place of a folder, or gives way to one, changed too.
		if before.id != "" && folderBefore == "" || after.id != "" && folderAfter == "" {
			changed[within+name] = true
			if len(changed) > c.limits.files {
				return errTooMuch
			}
		}
	}
	return nil
}

// tree reads the entries of a tree. It takes only trees git itself would write: with a name twice, two readers could
// see two different files.
func (c *changes) tree(id string) (map[string]entry, error) {
	entries := map[string]entry{}
	if id == "" {
		return entries, nil
	}
	if c.read++; c.read > c.limits.trees {
		return nil, errTooMuch
	}
	content, err := c.object(id, "tree")
	if err != nil {
		return nil, err
	}

	wrong := fmt.Errorf("read %s: it is no tree that git writes", id)
	last := ""
	for len(content) > 0 {
		header, rest, ok := bytes.Cut(content, []byte{0})
		mode, name, spaced := strings.Cut(string(header), " ")
		if !ok || !spaced || len(rest) < len(id)/2 || name == "" || name == "." || name == ".." || strings.Contains(name, "/") {
			return nil, wrong
		}
		if !slices.Contains([]string{folderMode, "100644", "100755", "100664", "120000", "160000"}, mode) {
			return nil, wrong
		}
		// Git orders a folder as if its name ended in a slash.
		order := name
		if mode == folderMode {
			order += "/"
		}
		if _, twice := entries[name]; twice || order <= last {
			return nil, wrong
		}
		last = order
		entries[name] = entry{mode: mode, id: hex.EncodeToString(rest[:len(id)/2])}
		content = rest[len(id)/2:]
	}
	return entries, nil
}
