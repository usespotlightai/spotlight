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
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
)

const largestCommit = 64 << 20

// falseObjectError is an object whose content is not what its id names. Git does not notice when it reads one.
type falseObjectError struct{ id string }

func (e *falseObjectError) Error() string {
	return fmt.Sprintf("the content of %s does not match its id", e.id)
}

var errMissing = errors.New("the repository does not have the object")

// readingGit is a git command on a checkout the agent can write to. It reads the objects as they are stored, and
// neither replacements, grafts and commit-graphs nor another host change what it finds.
func readingGit(ctx context.Context, repository string, args ...string) *exec.Cmd {
	command := exec.CommandContext(ctx, "git", append([]string{
		"-c", "safe.directory=*", "-c", "core.commitGraph=false", "-c", "core.fsmonitor=false", "-c", "protocol.allow=never",
		"--no-replace-objects",
	}, args...)...)
	command.Dir = repository
	command.Env = append(os.Environ(), "GIT_NO_REPLACE_OBJECTS=1", "GIT_GRAFT_FILE="+os.DevNull, "GIT_NO_LAZY_FETCH=1", "GIT_PROTOCOL_FROM_USER=0")

	return command
}

// trueObjects reads the objects of a repository and hashes each, so the agent cannot have one read for another.
type trueObjects struct {
	asks    io.WriteCloser
	answers *bufio.Reader
	command *exec.Cmd
	stop    context.CancelFunc
}

func openObjects(ctx context.Context, repository string) (*trueObjects, error) {
	ctx, stop := context.WithCancel(ctx)
	command := readingGit(ctx, repository, "cat-file", "--batch")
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
	header, err := o.answers.ReadString('\n')
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", id, err)
	}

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

// parentsIn names the parents in the content of a commit.
func parentsIn(commit []byte) []string {
	var parents []string
	_, rest, _ := bytes.Cut(commit, []byte("\n"))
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

// chainTo is the shortest way git tells of from descendant back to ancestor, without the ancestor. It is nil when git
// knows none. Git reads the commits without hashing them, so the chain still has to be checked.
func chainTo(ctx context.Context, repository, ancestor, descendant string) []string {
	listing := readingGit(ctx, repository, "rev-list", "--parents", "--ancestry-path", "--stdin")
	listing.Stdin = strings.NewReader(descendant + "\n^" + ancestor + "\n")
	listed, err := listing.Output()
	if err != nil || len(listed) == 0 {
		return nil
	}
	parents := map[string][]string{}
	for line := range strings.Lines(string(listed)) {
		ids := strings.Fields(line)
		parents[ids[0]] = ids[1:]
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
func contains(ctx context.Context, repository, ancestor, descendant string) (bool, error) {
	if ancestor == descendant {
		return true, nil
	}

	chain := chainTo(ctx, repository, ancestor, descendant)
	if chain == nil {
		return false, nil
	}
	objects, err := openObjects(ctx, repository)
	if err != nil {
		return false, nil
	}
	defer objects.close()
	go objects.ask(chain...)

	for at, id := range chain {
		commit, err := objects.next(id, "commit", largestCommit)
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
