package shell

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"maps"
	"os/exec"
	"strings"
	"syscall"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
)

const (
	waitDelay = 5 * time.Second
	MaxOutput = 16 * 1024
)

type Command struct {
	Dir   string
	Stdin string
	Env   map[string]string
	RunAs *account.User
	Name  string
	Args  []string
}

func Run(ctx context.Context, c Command) (string, error) {
	var output bytes.Buffer
	err := run(ctx, c, &output, &output)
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

func run(ctx context.Context, c Command, stdout, stderr *bytes.Buffer) error {
	command := exec.CommandContext(ctx, c.Name, c.Args...)
	command.Dir = c.Dir
	command.Env = account.Environment(c.Env, c.RunAs)
	command.Stdin = strings.NewReader(c.Stdin)
	command.SysProcAttr = c.RunAs.SysProcAttr()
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

	return command.Run()
}

func Git(ctx context.Context, dir string, as *account.User, args ...string) (string, error) {
	return GitWith(ctx, dir, nil, as, args...)
}

func GitWith(ctx context.Context, dir string, env map[string]string, as *account.User, args ...string) (string, error) {
	with := map[string]string{"GIT_TERMINAL_PROMPT": "0"}
	maps.Copy(with, env)
	return Run(ctx, Command{
		Dir:   dir,
		Env:   with,
		RunAs: as,
		Name:  "git",
		Args:  append([]string{"-c", "safe.directory=*", "-C", dir}, args...),
	})
}

func Tail(output string) string {
	if len(output) <= MaxOutput {
		return output
	}
	return output[len(output)-MaxOutput:]
}
