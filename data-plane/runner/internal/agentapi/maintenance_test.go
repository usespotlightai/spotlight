package agentapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/agentapi"
)

func getFrom(t *testing.T, server *agentapi.Server, path string) (int, string) {
	t.Helper()

	request, err := http.NewRequest(http.MethodGet, strings.TrimSuffix(server.URL(), "/")+path, nil)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	request.Header.Set("Authorization", "Bearer "+server.Token())

	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	defer response.Body.Close()

	read := new(bytes.Buffer)
	_, _ = read.ReadFrom(response.Body)

	return response.StatusCode, strings.TrimSpace(read.String())
}

func maintaining(t *testing.T, record agentapi.MaintenanceRecorder) *agentapi.Server {
	t.Helper()

	server := serve(t)
	server.Maintenance(
		func(context.Context) (json.RawMessage, error) {
			return json.RawMessage(`{"patternId":"p1","corrections":[{"id":"c1","source":"push"}]}`), nil
		},
		record,
	)

	return server
}

func TestPassesTheCorrectionsThroughWhole(t *testing.T) {
	server := maintaining(t, nil)

	status, body := getFrom(t, server, protocol.AgentAPIMaintenanceCorrectionsPath)

	if status != http.StatusOK || body != `{"patternId":"p1","corrections":[{"id":"c1","source":"push"}]}` {
		t.Fatalf("status = %d: %s", status, body)
	}
}

func TestCarriesAMaintenanceCheckToSpotlight(t *testing.T) {
	var got protocol.MaintenanceCheck
	server := maintaining(t, func(_ context.Context, check protocol.MaintenanceCheck) (json.RawMessage, error) {
		got = check
		return json.RawMessage(`{"caught":1,"missed":0,"tooWide":0,"notCheckable":0}`), nil
	})

	status, body := postTo(t, server, protocol.AgentAPIMaintenanceChecksPath, server.Token(),
		`{"command":"npx oxlint src","results":[{"correctionId":"c1","outcome":"caught","paths":["src/a.ts"]}]}`)

	if status != http.StatusOK || body != `{"caught":1,"missed":0,"tooWide":0,"notCheckable":0}` {
		t.Fatalf("status = %d: %s", status, body)
	}
	if got.Command != "npx oxlint src" || len(got.Results) != 1 || got.Results[0].Paths[0] != "src/a.ts" {
		t.Errorf("recorded %+v", got)
	}
}

func TestRejectsAnUnfitMaintenanceCheck(t *testing.T) {
	server := maintaining(t, func(context.Context, protocol.MaintenanceCheck) (json.RawMessage, error) {
		t.Error("recorded anyway")
		return nil, nil
	})

	for _, body := range []string{
		`{"command":" ","results":[]}`,
		`{"command":"make lint","results":[{"outcome":"caught"}]}`,
		`{"command":"make lint","results":[{"correctionId":"c1","outcome":"maybe"}]}`,
	} {
		if status, _ := postTo(t, server, protocol.AgentAPIMaintenanceChecksPath, server.Token(), body); status != http.StatusUnprocessableEntity {
			t.Errorf("status = %d for %s", status, body)
		}
	}

	if status, _ := postTo(t, server, protocol.AgentAPIMaintenanceChecksPath, server.Token(), "{"); status != http.StatusBadRequest {
		t.Errorf("status = %d for an unreadable check", status)
	}
}

func TestSaysWhenTheRunHasNoMaintenance(t *testing.T) {
	server := serve(t)

	if status, _ := getFrom(t, server, protocol.AgentAPIMaintenanceCorrectionsPath); status != http.StatusNotImplemented {
		t.Errorf("corrections: status = %d", status)
	}
	if status, _ := postTo(t, server, protocol.AgentAPIMaintenanceChecksPath, server.Token(),
		`{"command":"make lint","results":[]}`); status != http.StatusNotImplemented {
		t.Errorf("checks: status = %d", status)
	}
}

func TestTakesEachMaintenancePathOnlyWithItsMethod(t *testing.T) {
	server := maintaining(t, nil)

	if status, _ := postTo(t, server, protocol.AgentAPIMaintenanceCorrectionsPath, server.Token(), `{}`); status != http.StatusMethodNotAllowed {
		t.Errorf("post corrections: status = %d", status)
	}
	if status, _ := getFrom(t, server, protocol.AgentAPIMaintenanceChecksPath); status != http.StatusMethodNotAllowed {
		t.Errorf("get checks: status = %d", status)
	}
}

func TestRefusesTheCorrectionsToAnotherRunsToken(t *testing.T) {
	server := maintaining(t, nil)

	request, err := http.NewRequest(http.MethodGet, strings.TrimSuffix(server.URL(), "/")+protocol.AgentAPIMaintenanceCorrectionsPath, nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Authorization", "Bearer other")

	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusUnauthorized {
		t.Errorf("status = %d", response.StatusCode)
	}
}
