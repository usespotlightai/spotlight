package protocol_test

import (
	"encoding/json"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func TestKnowsTheSnapshotsSpotlightGrants(t *testing.T) {
	for _, name := range []string{"spotlight-0b6f3c2e-6c55-4b8e-9d7a-2f4e1a9c8d31", "spotlight-archive_1"} {
		if !protocol.IsSpotlightSnapshot(name) {
			t.Errorf("%q is a snapshot Spotlight grants", name)
		}
	}
	for _, name := range []string{
		"", "base-v1", "spotlight-", "spotlight-..", "spotlight-../x", "spotlight-a/b", "spotlight-a b",
		"spotlight-a.b", "spotlight-" + strings.Repeat("a", 65),
	} {
		if protocol.IsSpotlightSnapshot(name) {
			t.Errorf("%q is no snapshot Spotlight grants", name)
		}
	}
}

func TestKnowsTheNamesABaseCanHave(t *testing.T) {
	for _, name := range []string{"base-v1", "base.2026-12-09", "B_1", strings.Repeat("a", 128)} {
		if !protocol.IsBaseName(name) {
			t.Errorf("%q can name a base", name)
		}
	}
	for _, name := range []string{"", "-base", ".base", "base/v1", "base v1", "spotlight-archive_1", strings.Repeat("a", 129)} {
		if protocol.IsBaseName(name) {
			t.Errorf("%q cannot name a base", name)
		}
	}
}

func TestTellsAnAssignmentThatNamesNoStoreFromOneThatSaysNothing(t *testing.T) {
	read := func(body string) protocol.AssignedWorkingCopies {
		t.Helper()
		var assignment protocol.Assignment
		if err := json.Unmarshal([]byte(body), &assignment); err != nil {
			t.Fatal(err)
		}
		return assignment.WorkingCopies
	}

	if got := read(`{"runnerId":"runner_1"}`); got.Named || got.Store != nil {
		t.Errorf("an assignment with no workingCopies read as %+v", got)
	}
	if got := read(`{"runnerId":"runner_1","workingCopies":null}`); !got.Named || got.Store != nil {
		t.Errorf("an assignment that names no store read as %+v", got)
	}
	got := read(`{"runnerId":"runner_1","workingCopies":{"store":"pando-qa","base":"base-v1"}}`)
	if !got.Named || got.Store == nil || got.Store.Store != "pando-qa" || got.Store.Base == nil || *got.Store.Base != "base-v1" {
		t.Errorf("an assignment that names a store read as %+v", got)
	}
}

func TestWritesAnAssignmentsWorkingCopiesOnlyWhenTheyWereNamed(t *testing.T) {
	written := func(assignment protocol.Assignment) string {
		t.Helper()
		body, err := json.Marshal(assignment)
		if err != nil {
			t.Fatal(err)
		}
		return string(body)
	}

	if body := written(protocol.Assignment{}); strings.Contains(body, "workingCopies") {
		t.Errorf("wrote workingCopies the control plane never named: %s", body)
	}
	if body := written(protocol.Assignment{WorkingCopies: protocol.AssignedWorkingCopies{Named: true}}); !strings.Contains(body, `"workingCopies":null`) {
		t.Errorf("lost that the control plane named no store: %s", body)
	}
}
