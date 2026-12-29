package shell_test

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/shell"
)

func TestRunKeepsTheStartAndTheEndOfLongOutput(t *testing.T) {
	for _, each := range []struct{ printed, want string }{
		{"abcdefgh", "abcdefgh"},
		{"ab-------------------------------cdefgh", "ab\n… 31 bytes cut …\ncdefgh"},
	} {
		output, err := shell.Run(context.Background(), shell.Command{
			As:   account.TheRunner(),
			Name: "/bin/sh", Args: []string{"-c", "for c in $(echo \"$1\" | sed 's/./& /g'); do printf %s \"$c\"; done", "sh", each.printed}, Keep: 8,
		})
		if err != nil || output != each.want {
			t.Errorf("kept %q (%v), want %q", output, err, each.want)
		}
	}
}

func TestRunKeepsAllOutputWhereNothingLimitsIt(t *testing.T) {
	output, err := shell.Run(context.Background(), shell.Command{
		As:   account.TheRunner(),
		Name: "/bin/sh", Args: []string{"-c", "yes | head -c 9000000"},
	})
	if err != nil || len(output) != 8_999_999 || strings.Contains(output, "cut") {
		t.Errorf("kept %d bytes (%v)", len(output), err)
	}
}

func TestACommandThatEndedWellPassesThoughAProcessItLeftHoldsItsOutput(t *testing.T) {
	output, err := shell.Run(context.Background(), shell.Command{
		As:   account.TheRunner(),
		Name: "/bin/sh", Args: []string{"-c", "sleep 20 & echo done"}, EndsAlone: true,
	})
	if err != nil || output != "done" {
		t.Errorf("printed %q (%v)", output, err)
	}
}

func TestRunsNothingWhenNobodySaidWhoseFolderItIs(t *testing.T) {
	made := filepath.Join(t.TempDir(), "made")
	_, err := shell.Run(context.Background(), shell.Command{Name: "touch", Args: []string{made}})
	if _, missing := os.Stat(made); err == nil || missing == nil {
		t.Errorf("ran: %v", err)
	}
}

func TestStopsACommandThatNeverEndsItsOutput(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	for _, script := range []string{"yes", "yes >&2", "trap '' PIPE; while :; do echo more; done"} {
		_, err := shell.Run(ctx, shell.Command{As: account.TheRunner(), Name: "/bin/sh", Args: []string{"-c", script}, Most: 1 << 20})
		if err == nil || ctx.Err() != nil || !strings.Contains(err.Error(), "printed more") {
			t.Errorf("%s: %v", script, err)
		}
	}
	if output, err := shell.Run(ctx, shell.Command{As: account.TheRunner(), Name: "echo", Args: []string{"four"}, Most: 5}); err != nil || output != "four" {
		t.Errorf("a command within its limit: %q, %v", output, err)
	}
}
