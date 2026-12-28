package shell

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
)

const (
	waitDelay = 5 * time.Second
	MaxOutput = 16 * 1024
	// ExcerptFrom is how much of a command's output to keep when only its Excerpt is wanted.
	ExcerptFrom = 4 * 1024 * 1024
)

type Command struct {
	Dir   string
	Stdin string
	Env   map[string]string
	// As says whose folder the program works in, and so as whom it runs.
	As account.Owner
	// Bare gives it Env and the path to look for programs in, and nothing else of the runner's environment.
	Bare bool
	Name string
	Args []string
	// Most is how many bytes it may print before it is stopped. 0 is no limit.
	Most int
	// Keep is how many bytes of what it prints to keep, from the start and the end. 0 keeps all of it.
	Keep int
	// EndsAlone stops every process it leaves running in its process group.
	EndsAlone bool
}

func Run(ctx context.Context, c Command) (string, error) {
	output := &printed{keep: c.Keep}
	err := run(ctx, c, output, output)
	var exited *exec.ExitError
	if err != nil && !errors.As(err, &exited) && ctx.Err() == nil {
		return output.String(), fmt.Errorf("run %s: %w", c.Name, err)
	}

	return strings.TrimSpace(output.String()), err
}

// Output is what the command writes to its standard output, byte for byte. What it writes to its standard error is only in the error.
func Output(ctx context.Context, c Command) (string, error) {
	var output, complaint bytes.Buffer
	if err := run(ctx, c, &output, &complaint); err != nil {
		return "", fmt.Errorf("run %s: %w: %s", c.Name, err, Tail(strings.TrimSpace(complaint.String())))
	}

	return output.String(), nil
}

// OutputTo writes what the command prints to its standard output to a writer. What it writes to its standard error is only in the error.
func OutputTo(ctx context.Context, c Command, into io.Writer) error {
	var complaint bytes.Buffer
	if err := run(ctx, c, into, &complaint); err != nil {
		return fmt.Errorf("run %s: %w: %s", c.Name, err, Tail(strings.TrimSpace(complaint.String())))
	}
	return nil
}

// capped stops a command that prints more than it may.
type capped struct {
	into io.Writer
	left *atomic.Int64
	stop context.CancelFunc
}

func (c capped) Write(part []byte) (int, error) {
	if c.left.Add(-int64(len(part))) < 0 {
		c.stop()
		return 0, errTooMuch
	}
	return c.into.Write(part)
}

var errTooMuch = errors.New("it printed more than it may")

func run(ctx context.Context, c Command, stdout, stderr io.Writer) error {
	as, err := c.As.User()
	if err != nil {
		return err
	}
	var left atomic.Int64
	if c.Most > 0 {
		var stop context.CancelFunc
		ctx, stop = context.WithCancel(ctx)
		defer stop()
		left.Store(int64(c.Most))
		if stdout == stderr {
			stdout = &capped{into: stdout, left: &left, stop: stop}
			stderr = stdout
		} else {
			stdout, stderr = &capped{into: stdout, left: &left, stop: stop}, &capped{into: stderr, left: &left, stop: stop}
		}
	}

	command := exec.CommandContext(ctx, c.Name, c.Args...)
	command.Dir = c.Dir
	command.Env = account.Environment(c.Env, as)
	if c.Bare {
		command.Env = account.Bare(c.Env)
	}
	command.Stdin = strings.NewReader(c.Stdin)
	command.SysProcAttr = as.SysProcAttr()
	if command.SysProcAttr == nil {
		command.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	}
	command.Cancel = func() error {
		if command.Process == nil {
			return nil
		}
		return syscall.Kill(-command.Process.Pid, syscall.SIGKILL)
	}
	command.WaitDelay = waitDelay

	command.Stdout = stdout
	command.Stderr = stderr

	err = command.Run()
	if c.Most > 0 && left.Load() < 0 {
		return errTooMuch
	}
	if c.EndsAlone && command.Process != nil {
		_ = syscall.Kill(-command.Process.Pid, syscall.SIGKILL)
	}
	// It ended well, and only a process it left running still held its output.
	if errors.Is(err, exec.ErrWaitDelay) {
		return nil
	}

	return err
}

const (
	// mostGitPrints is above the list of files of the largest repositories.
	mostGitPrints = 256 << 20
	// gitTimeout ends a git command, and what it started, that has no other limit.
	gitTimeout = 10 * time.Minute
)

// Git runs git in a folder as the folder's owner. It returns what git answered, without its warnings; with an error, it
// returns all that git said.
func Git(ctx context.Context, dir string, as account.Owner, args ...string) (string, error) {
	if _, limited := ctx.Deadline(); !limited {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, gitTimeout)
		defer cancel()
	}
	var answer, complaint bytes.Buffer
	err := run(ctx, Command{
		Dir:  dir,
		Env:  map[string]string{"GIT_TERMINAL_PROMPT": "0"},
		As:   as,
		Most: mostGitPrints,
		Name: "git",
		Args: append([]string{"-c", "safe.directory=*", "-C", dir}, args...),
	}, &answer, &complaint)
	if err == nil {
		return strings.TrimSpace(answer.String()), nil
	}
	said := strings.TrimSpace(answer.String() + "\n" + complaint.String())
	if exited := (*exec.ExitError)(nil); !errors.As(err, &exited) && ctx.Err() == nil {
		return said, fmt.Errorf("run git: %w", err)
	}
	return said, err
}

// GitStarts says whether git works as the owner of folders at all. It reads the owner's settings and no repository.
func GitStarts(ctx context.Context, as account.Owner) error {
	said, err := Output(ctx, Command{
		Dir: "/", Env: map[string]string{"GIT_DIR": "/dev/null"}, As: as,
		Name: "git", Args: []string{"config", "--default", "yes", "--get", "spotlight.starts"},
	})
	if err == nil && strings.TrimSpace(said) == "" {
		return errors.New("git did not answer")
	}
	return err
}

func Tail(output string) string {
	if len(output) <= MaxOutput {
		return output
	}
	return output[len(output)-MaxOutput:]
}
