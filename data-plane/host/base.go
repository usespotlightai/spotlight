package host

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"usespotlight.ai/data-plane/control"
	"usespotlight.ai/data-plane/flagset"
	"usespotlight.ai/data-plane/host/internal/config"
	"usespotlight.ai/data-plane/host/internal/pool"
	"usespotlight.ai/data-plane/protocol"
)

const (
	// The control plane ends every build within its claim and build windows; the margin covers the polls.
	baseWait  = protocol.BaseClaimWindow + protocol.BaseBuildWindow + 15*time.Minute
	basePolls = 5 * time.Second
)

type baseBuilds interface {
	BuildBase(ctx context.Context, order protocol.BaseBuildRequest) (protocol.BaseBuild, error)
	BaseBuild(ctx context.Context, id string) (protocol.BaseBuild, error)
}

func buildBase(version string, args []string) error {
	flags := flag.NewFlagSet("base", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	line := flags.String("line", "", "")
	from := flags.String("from", "", "")
	wait := flags.Duration("wait", baseWait, "")
	rest, err := flagset.Interspersed(flags, args)
	if err != nil || len(rest) != 1 || *line == "" || *wait <= 0 {
		return fmt.Errorf("%s", baseHelp.Synopsis())
	}

	cfg, err := config.Load(version)
	if err != nil {
		return fmt.Errorf("%w\nTo set up this machine as a host, run: spotlight host init", err)
	}
	builds, err := pool.New(cfg.URL, cfg.Credential(), "")
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	order := protocol.BaseBuildRequest{Line: *line, Name: rest[0], From: *from}
	err = orderBase(ctx, os.Stdout, builds, order, *wait, basePolls)
	if errors.Is(err, control.ErrUnauthorized) {
		return fmt.Errorf("Spotlight at %s does not accept this host's credential. Check it with: spotlight host status", cfg.URL)
	}
	return err
}

func orderBase(
	ctx context.Context, out io.Writer, builds baseBuilds, order protocol.BaseBuildRequest, wait, every time.Duration,
) error {
	build, err := builds.BuildBase(ctx, order)
	if err != nil {
		return err
	}

	from := "an empty working copy"
	if order.From != "" {
		from = "base " + order.From
	}
	fmt.Fprintf(out, "Ordered base %s of %s from %s. A host of this pool or trust builds it. This waits up to %s.\n",
		order.Name, order.Line, from, short(wait))

	waiting, cancel := context.WithTimeout(ctx, wait)
	defer cancel()
	for build.State == protocol.BaseBuilding {
		select {
		case <-waiting.Done():
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return fmt.Errorf("base %s did not finish within %s", order.Name, short(wait))
		case <-time.After(every):
		}

		read, err := builds.BaseBuild(waiting, build.ID)
		switch {
		case err == nil:
			build = read
		case errors.Is(err, control.ErrUnauthorized) || isNotFound(err):
			return err
		case waiting.Err() == nil:
			fmt.Fprintf(out, "Could not read the build, so it tries again: %v\n", err)
		}
	}

	printSteps(out, build.Timings)
	if build.State != protocol.BaseBuilt {
		return fmt.Errorf("base %s was not built. %s", order.Name, build.Error)
	}

	fmt.Fprintf(out, "Built base %s. To start the working copies of the pool or trust from it, set in Terraform:\n", order.Name)
	fmt.Fprintf(out, "  base = %q\n", order.Name)
	return nil
}

func isNotFound(err error) bool {
	var rejection *control.ResponseError
	return errors.As(err, &rejection) && rejection.IsNotFound()
}

func printSteps(out io.Writer, timings *protocol.BaseTimings) {
	if timings == nil {
		return
	}
	for _, step := range []struct {
		name string
		ms   int64
	}{
		{"Open", timings.OpenMs},
		{"Warm", timings.WarmMs},
		{"Snapshot", timings.SnapshotMs},
		{"Close", timings.CloseMs},
	} {
		if step.ms > 0 {
			fmt.Fprintf(out, "  %-9s %s\n", step.name, short(time.Duration(step.ms)*time.Millisecond))
		}
	}
}

func short(d time.Duration) string {
	switch {
	case d < time.Second:
		return d.Round(time.Millisecond).String()
	case d < time.Minute:
		return d.Round(100 * time.Millisecond).String()
	}
	text := d.Round(time.Second).String()
	if strings.HasSuffix(text, "m0s") {
		text = strings.TrimSuffix(text, "0s")
	}
	if strings.HasSuffix(text, "h0m") {
		text = strings.TrimSuffix(text, "0m")
	}
	return text
}
