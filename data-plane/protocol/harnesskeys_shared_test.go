package protocol

import (
	"encoding/json"
	"os"
	"slices"
	"testing"
)

func TestTheHarnessKeyBindingsMatchWhatTheControlPlaneBinds(t *testing.T) {
	raw, err := os.ReadFile("testdata/harness-keys.json")
	if err != nil {
		t.Fatal(err)
	}
	var shared struct {
		Bindings []HarnessKeyBinding `json:"bindings"`
	}
	if err := json.Unmarshal(raw, &shared); err != nil {
		t.Fatal(err)
	}

	if !slices.Equal(shared.Bindings, harnessKeyBindings) {
		t.Errorf("testdata/harness-keys.json holds %v, the runner binds %v", shared.Bindings, harnessKeyBindings)
	}
}
