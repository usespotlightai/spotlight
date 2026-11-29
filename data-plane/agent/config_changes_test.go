package agent

import (
	"slices"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func TestConfigChangesSayWhatMovedOnTheJudge(t *testing.T) {
	plain := protocol.StationConfig{Harness: "claude-code"}
	judged := plain
	judged.Judge = &protocol.ConfigJudge{RubricHash: "aaaa"}
	retuned := plain
	retuned.Judge = &protocol.ConfigJudge{RubricHash: "bbbb"}

	for _, tc := range []struct {
		name     string
		was, now protocol.StationConfig
		want     []string
	}{
		{"added", plain, judged, []string{"judge added"}},
		{"removed", judged, plain, []string{"judge removed"}},
		{"retuned", judged, retuned, []string{"judge claims changed"}},
		{"unchanged", judged, judged, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := configChanges(tc.was, tc.now); !slices.Equal(got, tc.want) {
				t.Errorf("got %q, want %q", got, tc.want)
			}
		})
	}
}
