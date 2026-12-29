package stackcheck

import (
	"encoding/json"
	"os"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func TestEachStepAddsUpToThePatchTheControlPlaneMeans(t *testing.T) {
	raw, err := os.ReadFile("../../../protocol/testdata/stack-change.json")
	if err != nil {
		t.Fatal(err)
	}
	var shared struct {
		Change  protocol.StackChange `json:"change"`
		Patches []string             `json:"patches"`
	}
	if err := json.Unmarshal(raw, &shared); err != nil {
		t.Fatal(err)
	}
	if len(shared.Patches) != len(shared.Change.Steps) {
		t.Fatalf("%d patches for %d steps", len(shared.Patches), len(shared.Change.Steps))
	}

	hunks := stepHunks{}
	for at, step := range shared.Change.Steps {
		hunks.advance(step)
		if got := patchOf(shared.Change.Files, hunks); got != shared.Patches[at] {
			t.Errorf("%s adds up to\n%s\nwant\n%s", step.ID, got, shared.Patches[at])
		}
	}
}
