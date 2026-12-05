package ssh

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"runtime"
	"syscall"
	"time"

	"usespotlight.ai/data-plane/console"
	"usespotlight.ai/data-plane/credentials"
	"usespotlight.ai/data-plane/flagset"
	"usespotlight.ai/data-plane/help"
	"usespotlight.ai/data-plane/login"
)

var errStopped = errors.New("stopped")

type cli struct {
	env         func(string) string
	in          io.Reader
	out         io.Writer
	errs        io.Writer
	version     string
	binary      func() (string, error)
	system      string
	terminal    func() *console.Terminal
	login       func(ctx context.Context, given string) (string, error)
	deviceLogin func(ctx context.Context, address string, out io.Writer) (string, error)
	waitHint    time.Duration
}

func Main(args []string, version string) int {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	return newCLI(version).main(ctx, args)
}

func Forward(args []string, version string) int {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	c := newCLI(version)
	return c.exit(forwardHelp.Path, c.forward(ctx, args))
}

func newCLI(version string) cli {
	return cli{
		env:      os.Getenv,
		in:       os.Stdin,
		out:      os.Stdout,
		errs:     os.Stderr,
		version:  version,
		binary:   os.Executable,
		system:   runtime.GOOS,
		terminal: console.Open,
		waitHint: 10 * time.Second,
		login: func(ctx context.Context, given string) (string, error) {
			return login.LogIn(ctx, given, version)
		},
		deviceLogin: func(ctx context.Context, address string, out io.Writer) (string, error) {
			return login.ForEditor(ctx, address, version, out)
		},
	}
}

func (c cli) main(ctx context.Context, args []string) int {
	if len(args) == 0 {
		fmt.Fprintf(c.errs, "spotlight ssh: say which command\n%s\n", sshHelp.Synopsis())
		return 1
	}

	switch args[0] {
	case "setup":
		return c.exit(setupHelp.Path, c.setup(ctx, args[1:]))
	case "proxy":
		return c.exit(proxyHelp.Path, c.proxy(ctx, args[1:]))
	default:
		fmt.Fprintf(c.errs, "spotlight ssh: no command %q\n%s\n", "ssh "+args[0], sshHelp.Synopsis())
		return 1
	}
}

func (c cli) exit(command string, err error) int {
	switch {
	case err == nil:
		return 0
	case errors.Is(err, errStopped):
		return console.StoppedExit
	default:
		fmt.Fprintf(c.errs, "spotlight %s: %s\n", command, err)
		return 1
	}
}

func (c cli) parse(shown help.Command, args []string, flags func(*flag.FlagSet)) (string, []string, error) {
	address, _, positional, err := c.parseGiven(shown, args, flags)
	return address, positional, err
}

func (c cli) parseGiven(shown help.Command, args []string, flags func(*flag.FlagSet)) (string, bool, []string, error) {
	set := flag.NewFlagSet(shown.Path, flag.ContinueOnError)
	set.SetOutput(io.Discard)
	given := set.String("url", "", "the Spotlight address")
	if flags != nil {
		flags(set)
	}

	positional, err := flagset.Interspersed(set, args)
	if err != nil {
		return "", false, nil, fmt.Errorf("%s", shown.Synopsis())
	}

	address, err := credentials.Choose(c.env, *given)
	if err != nil {
		return "", false, nil, err
	}

	return address, *given != "" || c.env(credentials.URLVar) != "", positional, nil
}

func loginCommand(address string) string {
	return credentials.Command("spotlight login", address)
}
