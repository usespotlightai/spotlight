package host

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"

	"usespotlight.ai/data-plane/console"
	"usespotlight.ai/data-plane/flagset"
	"usespotlight.ai/data-plane/host/internal/config"
	"usespotlight.ai/data-plane/host/internal/install"
)

func restart(version string, args []string) error {
	flags := flag.NewFlagSet("restart", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	now := flags.Bool("now", false, "")
	if rest, err := flagset.Interspersed(flags, args); err != nil || len(rest) > 0 {
		return fmt.Errorf("%s", restartHelp.Synopsis())
	}

	cfg, err := config.Load(version)
	if err != nil {
		return fmt.Errorf("nothing restarted, because the host would not start: %w", config.Friendly(err))
	}
	pid, err := config.Serving(cfg.State)
	if err != nil {
		return err
	}
	if pid == 0 {
		return here().Start(os.Stdout)
	}

	return restartHost(os.Stdout, cfg, pid, *now)
}

func reload(version string, args []string) error {
	if len(args) > 0 {
		return fmt.Errorf("%s", reloadHelp.Synopsis())
	}

	cfg, err := config.Load(version)
	if err != nil {
		return fmt.Errorf("nothing reloaded, because %w", config.Friendly(err))
	}
	pid, err := config.Serving(cfg.State)
	if err != nil {
		return err
	}
	if pid == 0 {
		return fmt.Errorf("no host runs from %s", config.Path())
	}
	if err := syscall.Kill(pid, syscall.SIGHUP); err != nil {
		return fmt.Errorf("tell the host (process %d) to reload: %w", pid, err)
	}

	console.Step(os.Stdout, "The running host reloaded its settings, sandbox.env and egress.env")
	return nil
}

func logs(args []string) error {
	flags := flag.NewFlagSet("logs", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	follow := flags.Bool("f", false, "")
	flags.BoolVar(follow, "follow", false, "")
	lines := flags.Int("n", 100, "")
	if rest, err := flagset.Interspersed(flags, args); err != nil || len(rest) > 0 || *lines < 0 {
		return fmt.Errorf("%s", logsHelp.Synopsis())
	}

	read, err := here().Logs(*follow, *lines)
	if err != nil {
		return err
	}
	read.Stdin, read.Stdout, read.Stderr = os.Stdin, os.Stdout, os.Stderr

	var exited *exec.ExitError
	if err := read.Run(); errors.As(err, &exited) {
		return errReported
	} else if err != nil {
		return err
	}
	return nil
}

func uninstall(version string, args []string) error {
	flags := flag.NewFlagSet("uninstall", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	purge := flags.Bool("purge", false, "")
	yes := flags.Bool("yes", false, "")
	if rest, err := flagset.Interspersed(flags, args); err != nil || len(rest) > 0 {
		return fmt.Errorf("%s", uninstallHelp.Synopsis())
	}

	cfg, _ := config.Load(version)
	if _, installed := here().Installed(); installed {
		if err := here().Uninstall(os.Stdout); err != nil {
			return err
		}
	} else {
		fmt.Println("The host is not installed as a service.")
	}

	if !*purge && !*yes {
		if tty := console.Open(); tty != nil {
			*purge = tty.Confirm(fmt.Sprintf("Also delete the settings %s and the state %s?", config.Path(), cfg.State))
			tty.Close()
		}
	}
	if *purge {
		if err := os.Remove(config.Path()); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		console.Step(os.Stdout, "Deleted "+config.Path())
		if err := purgeState(cfg.State); err != nil {
			return err
		}
	} else {
		fmt.Printf("The settings stay in %s.\n", config.Path())
	}

	if binary, err := os.Executable(); err == nil {
		fmt.Printf("To remove the binary too: rm %s\n", binary)
	}
	return nil
}

// purgeState deletes only a directory a host made, so a mistaken state setting cannot take a home directory with it.
func purgeState(state string) error {
	if _, err := os.Stat(filepath.Join(state, "host-id")); err != nil {
		fmt.Printf("%s holds no host-id, so it stays.\n", state)
		return nil
	}
	if err := os.RemoveAll(state); err != nil {
		return err
	}
	console.Step(os.Stdout, "Deleted "+state)
	return nil
}

func updateService(version string) error {
	return here().Update(os.Stdout, func() error {
		cfg, err := config.Load(version)
		if err != nil {
			return fmt.Errorf("nothing updated, because %w", config.Friendly(err))
		}
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		defer cancel()
		return busy(runningSandboxes(ctx, cfg))
	})
}

func busy(running int, err error) error {
	const why = "macOS loads the new service file only when the host restarts, so nothing changed"
	switch {
	case err != nil:
		return fmt.Errorf("could not see whether sandboxes run. %s: %w", why, err)
	case running == 1:
		return fmt.Errorf("1 sandbox runs. %s. Run this again when it has finished", why)
	case running > 1:
		return fmt.Errorf("%d sandboxes run. %s. Run this again when they have finished", running, why)
	}
	return nil
}

const (
	shortStopFix  = "spotlight host update-service"
	shortStopSafe = "Until then, restart with spotlight host restart, without --now"
)

// shortStop gives the limit of a service that may kill the host before it has saved a large workspace.
func shortStop(ctx context.Context, cfg config.Config) (string, bool) {
	if cfg.WorkingCopyHook == "" {
		return "", false
	}
	limit, known := here().LimitInEffect(ctx)
	if !known || limit >= install.StopLimit {
		return "", false
	}
	return install.Seconds(limit), true
}

func warnOfShortStop(ctx context.Context, cfg config.Config, log *slog.Logger) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	if limit, short := shortStop(ctx, cfg); short {
		log.Warn("the service kills the host "+limit+" after a stop, but saving a large workspace may take up to 4 minutes. "+
			"To fix it, run "+shortStopFix+". "+shortStopSafe, "limit", limit)
	}
}
