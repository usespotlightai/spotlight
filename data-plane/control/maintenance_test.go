package control_test

import (
	"context"
	"io"
	"net/http"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func TestMaintenanceCorrectionsPassesTheAnswerThroughWhole(t *testing.T) {
	var received string
	client := serve(t, func(w http.ResponseWriter, r *http.Request) {
		received = r.Method + " " + r.URL.RequestURI()
		_, _ = w.Write([]byte(`{"patternId":"p1","corrections":[]}`))
	})

	answer, err := client.MaintenanceCorrections(context.Background(), "run_1")
	if err != nil {
		t.Fatal(err)
	}

	if received != "GET /api/runs/run_1/maintenance/corrections" || string(answer) != `{"patternId":"p1","corrections":[]}` {
		t.Errorf("received %s, answered %s", received, answer)
	}
}

func TestRecordMaintenanceCheckPostsEveryResultWithAPathList(t *testing.T) {
	var received string
	client := serve(t, func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		received = r.Method + " " + r.URL.RequestURI() + " " + string(body)
		_, _ = w.Write([]byte(`{"caught":1,"missed":0,"tooWide":0,"notCheckable":1}`))
	})

	answer, err := client.RecordMaintenanceCheck(context.Background(), "run_1", protocol.MaintenanceCheck{
		Command: "npx oxlint src",
		Results: []protocol.MaintenanceResult{
			{CorrectionID: "c1", Outcome: protocol.MaintenanceCaught, Paths: []string{"src/a.ts"}, PathsOmitted: 2},
			{CorrectionID: "c2", Outcome: protocol.MaintenanceNotCheckable},
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	want := `POST /api/runs/run_1/maintenance/checks {"command":"npx oxlint src","results":[` +
		`{"correctionId":"c1","outcome":"caught","paths":["src/a.ts"],"pathsOmitted":2},` +
		`{"correctionId":"c2","outcome":"not-checkable","paths":[],"pathsOmitted":0}]}`
	if received != want || string(answer) != `{"caught":1,"missed":0,"tooWide":0,"notCheckable":1}` {
		t.Errorf("received %s, answered %s", received, answer)
	}
}
