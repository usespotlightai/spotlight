package protocol

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"
)

type maintenanceContract struct {
	Outcomes []string `json:"outcomes"`
	Limits   struct {
		Paths      int `json:"paths"`
		PathLength int `json:"pathLength"`
	} `json:"limits"`
	Corrections json.RawMessage `json:"corrections"`
	Check       json.RawMessage `json:"check"`
	Tally       json.RawMessage `json:"tally"`
}

func TestTheMaintenanceTypesMatchWhatTheControlPlaneSends(t *testing.T) {
	raw, err := os.ReadFile("testdata/maintenance.json")
	if err != nil {
		t.Fatal(err)
	}
	var shared maintenanceContract
	if err := json.Unmarshal(raw, &shared); err != nil {
		t.Fatal(err)
	}

	if !slices.Equal(shared.Outcomes, MaintenanceOutcomes) {
		t.Errorf("testdata/maintenance.json lists outcomes %v, the runner %v", shared.Outcomes, MaintenanceOutcomes)
	}

	if shared.Limits.Paths != MaintenanceMaxPaths || shared.Limits.PathLength != MaintenanceMaxPathLength {
		t.Errorf("testdata/maintenance.json limits paths to %+v, the runner to %d paths of %d characters",
			shared.Limits, MaintenanceMaxPaths, MaintenanceMaxPathLength)
	}

	sameShape(t, "corrections", shared.Corrections, &MaintenanceCorrections{})
	sameShape(t, "check", shared.Check, &MaintenanceCheck{})
	sameShape(t, "tally", shared.Tally, &MaintenanceCheckAnswer{})
}

func sameShape[T any](t *testing.T, name string, raw json.RawMessage, into *T) {
	t.Helper()

	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(into); err != nil {
		t.Errorf("%s: the runner does not read every field the control plane sends: %v", name, err)
		return
	}

	encoded, err := json.Marshal(into)
	if err != nil {
		t.Fatal(err)
	}
	var want, got any
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(encoded, &got); err != nil {
		t.Fatal(err)
	}
	wantText, _ := json.Marshal(want)
	gotText, _ := json.Marshal(got)
	if !bytes.Equal(wantText, gotText) {
		t.Errorf("%s: the runner writes\n%s\nthe control plane has\n%s", name, gotText, wantText)
	}
}

func TestAMaintenanceCheckReportsAtMostTheAcceptedPaths(t *testing.T) {
	long := strings.Repeat("a", MaintenanceMaxPathLength+1)
	paths := []string{long}
	for at := range MaintenanceMaxPaths + 20 {
		paths = append(paths, fmt.Sprintf("src/%03d.ts", at))
	}

	reported, omitted := MaintenanceReportedPaths(paths)

	if len(reported) != MaintenanceMaxPaths || reported[0] != "src/000.ts" || slices.Contains(reported, long) {
		t.Errorf("reported %d paths starting %q", len(reported), reported[0])
	}
	if omitted != 21 {
		t.Errorf("left out %d paths, want 21", omitted)
	}
	if got, none := MaintenanceReportedPaths(nil); got == nil || len(got) != 0 || none != 0 {
		t.Errorf("reported %#v and left out %d for no paths, want an empty list and 0", got, none)
	}
}
