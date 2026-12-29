package gitproxy

import (
	"testing"

	"usespotlight.ai/data-plane/runner/internal/account"
)

func TestHoldsLittleOfWhatGitSays(t *testing.T) {
	saying(t, `exec tr '\0' x < /dev/zero`)
	command, err := checkout{dir: t.TempDir(), as: account.OwnerOf(nil)}.git(t.Context(), "rev-parse")
	if err != nil {
		t.Fatal(err)
	}
	if said, err := saidBy(command); err == nil || len(said) > mostSaid {
		t.Errorf("held %d bytes, %v", len(said), err)
	}
}
