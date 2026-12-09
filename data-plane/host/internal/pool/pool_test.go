package pool_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"usespotlight.ai/data-plane/control"
	"usespotlight.ai/data-plane/host/internal/pool"
	"usespotlight.ai/data-plane/protocol"
)

func serve(t *testing.T, handle http.HandlerFunc) *pool.Client {
	t.Helper()

	server := httptest.NewServer(handle)
	t.Cleanup(server.Close)

	client, err := pool.New(server.URL, control.Bearer("pool-token"), "host_1")
	if err != nil {
		t.Fatal(err)
	}

	return client
}

func TestClaimOffersTheImagesHarnessesAndGetsTheAssignment(t *testing.T) {
	var received protocol.HostClaim
	var path, auth string

	client := serve(t, func(w http.ResponseWriter, r *http.Request) {
		path, auth = r.URL.Path, r.Header.Get("Authorization")
		_ = json.NewDecoder(r.Body).Decode(&received)
		_ = json.NewEncoder(w).Encode(protocol.Assignment{
			RunnerID: "runner_1",
			Token:    "one-run",
			Work:     protocol.ClaimResponse{Kind: protocol.ClaimedRun, Run: &protocol.Run{ID: "run_1"}},
		})
	})

	assignment, err := client.Claim(context.Background(), protocol.HostClaim{Image: "ghcr.io/acme/api-runner:main"})
	if err != nil {
		t.Fatalf("claim: %v", err)
	}

	if path != "/api/hosts/claim" || auth != "Bearer pool-token" {
		t.Errorf("received %s with %q", path, auth)
	}
	if received.Host != "host_1" || received.Image != "ghcr.io/acme/api-runner:main" {
		t.Errorf("offered %+v", received)
	}
	if assignment.RunnerID != "runner_1" || assignment.Token != "one-run" || assignment.Work.Run.ID != "run_1" {
		t.Errorf("assignment %+v", assignment)
	}
}

func TestClaimTreatsAnEmptyQueueAsOrdinary(t *testing.T) {
	client := serve(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})

	assignment, err := client.Claim(context.Background(), protocol.HostClaim{})
	if err != nil || assignment != nil {
		t.Fatalf("got %+v, %v", assignment, err)
	}
}

func TestClaimRejectsWorkWithNoCredential(t *testing.T) {
	client := serve(t, func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(protocol.Assignment{Work: protocol.ClaimResponse{Kind: protocol.ClaimedRun}})
	})

	if _, err := client.Claim(context.Background(), protocol.HostClaim{}); err == nil {
		t.Fatal("expected work with no credential to be rejected")
	}
}

func TestClaimTakesASandboxWithNoRunOnlyWithItsCredential(t *testing.T) {
	answer := `{"runnerId":null,"token":null,"egressToken":null,"sandboxId":"sandbox_1","sandboxToken":"sandbox-token",` +
		`"allowedHosts":["archives.example.com"],"reused":false,"work":{"kind":"sandbox","run":null,"check":null}}`
	client := serve(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(answer))
	})

	assignment, err := client.Claim(context.Background(), protocol.HostClaim{})
	if err != nil || !assignment.StartsSandboxOnly() || assignment.SandboxToken != "sandbox-token" ||
		len(assignment.AllowedHosts) != 1 {
		t.Fatalf("got %+v, %v", assignment, err)
	}

	bare := serve(t, func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(protocol.Assignment{SandboxID: "sandbox_1", Work: protocol.ClaimResponse{Kind: protocol.ClaimedSandbox}})
	})
	if _, err := bare.Claim(context.Background(), protocol.HostClaim{}); err == nil {
		t.Fatal("took a sandbox with no credential")
	}
}

func TestAnUnauthorizedCredentialSaysSo(t *testing.T) {
	client := serve(t, func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "unknown pool token", http.StatusUnauthorized)
	})

	if _, err := client.Claim(context.Background(), protocol.HostClaim{}); !errors.Is(err, control.ErrUnauthorized) {
		t.Fatalf("expected an unauthorized error, got %v", err)
	}
}

func TestHeartbeatIsSentUnderTheHostAndAnswersItsWorkspace(t *testing.T) {
	var method, path string
	var reported protocol.HostHeartbeat

	client := serve(t, func(w http.ResponseWriter, r *http.Request) {
		method, path = r.Method, r.URL.Path
		_ = json.NewDecoder(r.Body).Decode(&reported)
		_ = json.NewEncoder(w).Encode(protocol.HeartbeatResponse{Workspace: "workspace_1"})
	})

	heartbeat, err := client.Heartbeat(context.Background(), protocol.HostHeartbeat{
		Name: "build-box", Capacity: 2, Running: []string{"runner_1"},
	})
	if err != nil {
		t.Fatalf("heartbeat: %v", err)
	}

	if method != http.MethodPut || path != "/api/hosts/host_1" {
		t.Errorf("sent the heartbeat with %s %s", method, path)
	}
	if reported.Name != "build-box" || reported.Capacity != 2 || len(reported.Running) != 1 {
		t.Errorf("reported %+v", reported)
	}
	if heartbeat.Workspace != "workspace_1" {
		t.Errorf("heartbeat %+v", heartbeat)
	}
}

func TestDeregisterIsSentUnderTheHost(t *testing.T) {
	var method, path string
	client := serve(t, func(w http.ResponseWriter, r *http.Request) {
		method, path = r.Method, r.URL.Path
		w.WriteHeader(http.StatusNoContent)
	})

	if err := client.Deregister(context.Background()); err != nil {
		t.Fatalf("deregister: %v", err)
	}
	if method != http.MethodDelete || path != "/api/hosts/host_1" {
		t.Errorf("deregistered with %s %s", method, path)
	}
}

func TestClaimCallNamesThisHostAndRecordCallResponseRecordsIt(t *testing.T) {
	var paths []string
	var received protocol.HostCallClaim
	var recorded protocol.HostCallResponse
	client := serve(t, func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.URL.Path)
		if r.URL.Path == "/api/hosts/calls/claim" {
			_ = json.NewDecoder(r.Body).Decode(&received)
			_ = json.NewEncoder(w).Encode(protocol.HostCall{ID: "call_1", URL: "https://audit.acme.internal/"})
			return
		}
		_ = json.NewDecoder(r.Body).Decode(&recorded)
		w.WriteHeader(http.StatusNoContent)
	})

	call, err := client.ClaimCall(context.Background())
	if err != nil || call.ID != "call_1" || received.Host != "host_1" {
		t.Fatalf("claimed %+v as %+v: %v", call, received, err)
	}
	if err := client.RecordCallResponse(context.Background(), call.ID, protocol.HostCallResponse{Status: 204}); err != nil {
		t.Fatal(err)
	}
	if len(paths) != 2 || paths[1] != "/api/hosts/calls/call_1/response" {
		t.Errorf("received %v", paths)
	}
	if recorded.Host != "host_1" || recorded.Status != 204 {
		t.Errorf("recorded as %+v, not as the host that claimed it", recorded)
	}
}

func TestReportsABaseBuildAsThisHost(t *testing.T) {
	var received map[string]any
	var method, path string
	client := serve(t, func(w http.ResponseWriter, r *http.Request) {
		method, path = r.Method, r.URL.Path
		_ = json.NewDecoder(r.Body).Decode(&received)
		w.WriteHeader(http.StatusNoContent)
	})

	err := client.ReportBaseBuild(context.Background(), "sandbox_b", protocol.BaseBuildReport{
		Outcome: protocol.BaseBuilt, Timings: protocol.BaseTimings{OpenMs: 5},
	})
	if err != nil {
		t.Fatal(err)
	}

	if method != http.MethodPut || path != "/api/hosts/bases/sandbox_b" {
		t.Errorf("sent %s %s", method, path)
	}
	if received["host"] != "host_1" || received["outcome"] != "built" || received["error"] != nil {
		t.Errorf("reported %v", received)
	}
}
