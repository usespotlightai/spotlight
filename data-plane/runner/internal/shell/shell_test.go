package shell_test

import (
	"context"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/runner/internal/shell"
)

func TestRunKeepsTheStartAndTheEndOfLongOutput(t *testing.T) {
	for _, each := range []struct{ printed, want string }{
		{"abcdefgh", "abcdefgh"},
		{"ab-------------------------------cdefgh", "ab\n… 31 bytes cut …\ncdefgh"},
	} {
		output, err := shell.Run(context.Background(), shell.Command{
			Name: "/bin/sh", Args: []string{"-c", "for c in $(echo \"$1\" | sed 's/./& /g'); do printf %s \"$c\"; done", "sh", each.printed}, Keep: 8,
		})
		if err != nil || output != each.want {
			t.Errorf("kept %q (%v), want %q", output, err, each.want)
		}
	}
}

func TestRunKeepsAllOutputWhereNothingLimitsIt(t *testing.T) {
	output, err := shell.Run(context.Background(), shell.Command{
		Name: "/bin/sh", Args: []string{"-c", "yes | head -c 9000000"},
	})
	if err != nil || len(output) != 8_999_999 || strings.Contains(output, "cut") {
		t.Errorf("kept %d bytes (%v)", len(output), err)
	}
}

func TestACommandThatEndedWellPassesThoughAProcessItLeftHoldsItsOutput(t *testing.T) {
	output, err := shell.Run(context.Background(), shell.Command{
		Name: "/bin/sh", Args: []string{"-c", "sleep 20 & echo done"}, EndsAlone: true,
	})
	if err != nil || output != "done" {
		t.Errorf("printed %q (%v)", output, err)
	}
}
