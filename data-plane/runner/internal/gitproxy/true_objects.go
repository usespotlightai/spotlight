package gitproxy

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"hash"
	"io"
	"maps"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
)

// limits is how much of a history one push is checked across. Past any of them the push counts as a rewrite.
type limits struct {
	// commits is how many commits may lie between the two ends of one branch.
	commits int
	// commit is how many bytes one commit may have.
	commit int
	// time is for all the branches of the push together.
	time time.Duration
}

var pushLimits = limits{commits: 100_000, commit: 64 << 20, time: 30 * time.Second}

// falseObjectError is an object whose content is not what its id names. Git does not notice when it reads one.
type falseObjectError struct{ id string }

func (e *falseObjectError) Error() string {
	return fmt.Sprintf("the content of %s does not match its id", e.id)
}

// errBusy is a push that waited for others for as long as its own check may take.
var errBusy = errors.New("other pushes were checked for too long")

var errMissing = errors.New("the repository does not have the object")

// checkout is a repository the agent can write to, and who it belongs to. Git reads it as its owner, so what git
// answers is no more than the agent's word: it can be false, never end or never come. Only what is hashed here counts.
type checkout struct {
	dir string
	as  account.Owner
	// env names another place to read objects from.
	env map[string]string
}

// has says whether git finds an object. Whether it is the one its id names shows only when it is read.
func (c checkout) has(ctx context.Context, id string) bool {
	asked, err := c.git(ctx, "cat-file", "-e", id)
	return err == nil && asked.Run() == nil
}

// gets makes a folder the owner's.
func (c checkout) gets(folder string) error {
	as, err := c.as.User()
	if err != nil || as == nil {
		return err
	}
	return os.Lchown(folder, int(as.UID), int(as.GID))
}

// git is a git command on the checkout. It reads the objects as they are stored, and neither replacements, grafts and
// commit-graphs nor another host change what it finds.
func (c checkout) git(ctx context.Context, args ...string) (*exec.Cmd, error) {
	as, err := c.as.User()
	if err != nil {
		return nil, err
	}
	command := exec.CommandContext(ctx, "git", append([]string{
		"-c", "safe.directory=*", "-c", "core.commitGraph=false", "-c", "core.fsmonitor=false", "-c", "protocol.allow=never",
		"--no-replace-objects",
	}, args...)...)
	command.Dir = c.dir
	env := map[string]string{
		"GIT_NO_REPLACE_OBJECTS": "1", "GIT_GRAFT_FILE": os.DevNull, "GIT_NO_LAZY_FETCH": "1", "GIT_PROTOCOL_FROM_USER": "0",
	}
	maps.Copy(env, c.env)
	command.Env = account.Environment(env, as)
	command.SysProcAttr = as.SysProcAttr()
	command.WaitDelay = time.Second

	return command, nil
}

// trueObjects reads the objects of a repository and hashes each, so the agent cannot have one read for another.
type trueObjects struct {
	asks    io.WriteCloser
	answers *bufio.Reader
	command *exec.Cmd
	stop    context.CancelFunc
}

// endsWith ends the reading of what git prints when its time is over, also when a process that outlives git still
// holds the other end.
func endsWith(ctx context.Context, printed io.Closer) {
	context.AfterFunc(ctx, func() { _ = printed.Close() })
}

func openObjects(ctx context.Context, repository checkout) (*trueObjects, error) {
	ctx, stop := context.WithCancel(ctx)
	command, err := repository.git(ctx, "cat-file", "--batch")
	if err != nil {
		stop()
		return nil, err
	}
	asks, err := command.StdinPipe()
	if err != nil {
		stop()
		return nil, err
	}
	answers, err := command.StdoutPipe()
	if err != nil {
		stop()
		return nil, err
	}
	if err := command.Start(); err != nil {
		stop()
		return nil, err
	}
	endsWith(ctx, answers)

	return &trueObjects{asks: asks, answers: bufio.NewReader(answers), command: command, stop: stop}, nil
}

func (o *trueObjects) close() {
	o.stop()
	_ = o.asks.Close()
	_ = o.command.Wait()
}

// ask asks for objects by their full ids, and next gives them in that order. Git may answer the first before it was
// asked for the last, so ask in a goroutine of its own for more than a few.
func (o *trueObjects) ask(ids ...string) {
	asks := bufio.NewWriter(o.asks)
	for _, id := range ids {
		// When git is gone, next says so.
		_, _ = asks.WriteString(id + "\n")
	}
	_ = asks.Flush()
}

// next gives the content of the object asked for next, which has this id.
func (o *trueObjects) next(id, kind string, largest int) ([]byte, error) {
	// A header longer than the reader's buffer is none.
	line, err := o.answers.ReadSlice('\n')
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", id, err)
	}

	header := string(line)
	fields := strings.Fields(header)
	if len(fields) == 2 && fields[1] == "missing" {
		return nil, errMissing
	}
	if len(fields) != 3 {
		return nil, fmt.Errorf("read %s: git answered %q", id, strings.TrimSpace(header))
	}
	size, err := strconv.Atoi(fields[2])
	if err != nil || size < 0 || size > largest {
		return nil, fmt.Errorf("read %s: a size of %s is out of range", id, fields[2])
	}

	content := make([]byte, size+1)
	if _, err := io.ReadFull(o.answers, content); err != nil {
		return nil, fmt.Errorf("read %s: %w", id, err)
	}
	content = content[:size]

	if fields[1] != kind || idOf(kind, content, len(id)) != id {
		return nil, &falseObjectError{id: id}
	}

	return content, nil
}

// idOf is the id git gives an object, in the object format whose ids have that many digits.
func idOf(kind string, content []byte, digits int) string {
	var sum hash.Hash = sha1.New()
	if digits == hex.EncodedLen(sha256.Size) {
		sum = sha256.New()
	}
	_, _ = fmt.Fprintf(sum, "%s %d\x00", kind, len(content))
	_, _ = sum.Write(content)

	return hex.EncodeToString(sum.Sum(nil))
}

// parentsIn names the parents in the content of a commit. A commit begins with its tree, then its parents, then the
// rest; anything else, such as a "parent " line in the message or a signature, is not a parent. An object that does
// not begin with a tree line is no commit this reads parents from.
func parentsIn(commit []byte) []string {
	first, rest, _ := bytes.Cut(commit, []byte("\n"))
	if !bytes.HasPrefix(first, []byte("tree ")) {
		return nil
	}
	var parents []string
	for {
		line, after, _ := bytes.Cut(rest, []byte("\n"))
		parent, ok := bytes.CutPrefix(line, []byte("parent "))
		if !ok {
			return parents
		}
		parents = append(parents, string(parent))
		rest = after
	}
}

// mostListed is how much of a list of commits the runner holds, far more than the most commits of a push need.
const mostListed = 32 << 20

// chainTo is the shortest way git tells of from descendant back to ancestor, without the ancestor. It is nil when git
// knows none, or more than most commits lie between them. Git reads the commits without hashing them, so the chain still has to be checked.
func chainTo(ctx context.Context, repository checkout, ancestor, descendant string, most int) []string {
	ctx, cancel := context.WithCancel(ctx)
	listing, err := repository.git(ctx, "rev-list", "--parents", "--ancestry-path", "--stdin")
	if err != nil {
		cancel()
		return nil
	}
	listing.Stdin = strings.NewReader(descendant + "\n^" + ancestor + "\n")
	out, err := listing.StdoutPipe()
	if err != nil {
		cancel()
		return nil
	}
	if err := listing.Start(); err != nil {
		cancel()
		return nil
	}
	endsWith(ctx, out)
	// The cancel comes first: it ends a listing that was not read to its end, which Wait would wait for.
	defer func() { _ = listing.Wait() }()
	defer cancel()

	parents := map[string][]string{}
	listed := &io.LimitedReader{R: out, N: mostListed}
	lines := bufio.NewScanner(listed)
	lines.Buffer(make([]byte, 0, 64*1024), 1<<20)
	for read := 0; lines.Scan(); read++ {
		if read >= most {
			return nil
		}
		ids := strings.Fields(lines.Text())
		if len(ids) == 0 {
			continue
		}
		if slices.ContainsFunc(ids, func(id string) bool { return len(id) != len(descendant) }) {
			return nil
		}
		parents[ids[0]] = ids[1:]
	}
	if lines.Err() != nil || listed.N <= 0 || len(parents) == 0 {
		return nil
	}

	child := map[string]string{descendant: ""}
	for next := []string{descendant}; len(next) > 0; next = next[1:] {
		for _, parent := range parents[next[0]] {
			if _, seen := child[parent]; seen {
				continue
			}
			child[parent] = next[0]
			if parent == ancestor {
				var chain []string
				for at := next[0]; at != ""; at = child[at] {
					chain = append(chain, at)
				}
				slices.Reverse(chain)
				return chain
			}
			next = append(next, parent)
		}
	}

	return nil
}

// contains says whether descendant has ancestor in its history. The chain of commits git tells of has to lead from
// one to the other by their true content too. A history that is not all there says no; a commit that is not what its
// id names is a falseObjectError.
func (l limits) contains(ctx context.Context, repository checkout, ancestor, descendant string) (bool, error) {
	if ancestor == descendant {
		return true, nil
	}

	chain := chainTo(ctx, repository, ancestor, descendant, l.commits)
	if chain == nil {
		return false, nil
	}
	return l.leads(ctx, repository, ancestor, chain)
}

// leads says whether the true content of the commits of a chain leads from each to the next, and from the last to
// ancestor.
func (l limits) leads(ctx context.Context, repository checkout, ancestor string, chain []string) (bool, error) {
	objects, err := openObjects(ctx, repository)
	if err != nil {
		return false, nil
	}
	defer objects.close()
	go objects.ask(chain...)

	for at, id := range chain {
		commit, err := objects.next(id, "commit", l.commit)
		if wrong := (*falseObjectError)(nil); errors.As(err, &wrong) {
			return false, wrong
		}
		if err != nil {
			return false, nil
		}
		parent := ancestor
		if at+1 < len(chain) {
			parent = chain[at+1]
		}
		if !slices.Contains(parentsIn(commit), parent) {
			return false, nil
		}
	}

	return true, nil
}
