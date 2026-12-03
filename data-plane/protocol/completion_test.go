package protocol

import (
	"encoding/json"
	"os"
	"slices"
	"testing"
)

func TestTheCompletionRulesMatchWhatTheControlPlaneRefuses(t *testing.T) {
	raw, err := os.ReadFile("testdata/completion.json")
	if err != nil {
		t.Fatal(err)
	}
	var shared struct {
		Outcomes    []CompletionOutcome `json:"outcomes"`
		Completions []struct {
			Completion json.RawMessage `json:"completion"`
			Valid      bool            `json:"valid"`
		} `json:"completions"`
	}
	if err := json.Unmarshal(raw, &shared); err != nil {
		t.Fatal(err)
	}

	if !slices.Equal(shared.Outcomes, CompletionOutcomes) {
		t.Errorf("testdata/completion.json lists %v, the runner %v", shared.Outcomes, CompletionOutcomes)
	}
	for _, sample := range shared.Completions {
		var completion Completion
		if err := json.Unmarshal(sample.Completion, &completion); err != nil {
			t.Fatal(err)
		}
		if err := completion.Validate(); (err == nil) != sample.Valid {
			t.Errorf("%s: valid is %t, the runner says %v", sample.Completion, sample.Valid, err)
		}
	}
}
