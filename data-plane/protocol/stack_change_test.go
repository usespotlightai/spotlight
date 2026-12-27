package protocol

import (
	"encoding/json"
	"os"
	"testing"
)

func TestTheStackChangeTypesMatchWhatTheControlPlaneSends(t *testing.T) {
	raw, err := os.ReadFile("testdata/stack-change.json")
	if err != nil {
		t.Fatal(err)
	}
	var shared struct {
		Change json.RawMessage `json:"change"`
	}
	if err := json.Unmarshal(raw, &shared); err != nil {
		t.Fatal(err)
	}

	sameShape(t, "change", shared.Change, &StackChange{})
}
