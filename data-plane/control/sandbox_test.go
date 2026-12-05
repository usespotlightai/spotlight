package control_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/control"
	"usespotlight.ai/data-plane/protocol"
)

func TestASandboxArchivesWithItsOwnToken(t *testing.T) {
	var seen []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = append(seen, r.Method+" "+r.URL.Path+" "+r.Header.Get("Authorization"))
		switch {
		case r.Method == http.MethodGet:
			w.WriteHeader(http.StatusNoContent)
		case r.URL.Path == "/api/sandboxes/sandbox_1/working-copy-archive":
			_ = json.NewEncoder(w).Encode(protocol.ArchiveGrant{ID: "archive_1", URL: "https://storage.test/put"})
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	t.Cleanup(server.Close)

	sandbox, err := control.ForSandbox(server.URL, "sandbox_1", "sandbox-token")
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	stored, err := sandbox.WorkingCopyArchive(ctx)
	if err != nil || stored != nil {
		t.Fatalf("restores %+v, %v", stored, err)
	}
	grant, err := sandbox.GrantArchive(ctx, protocol.ArchiveRequest{Size: 1024, SHA256: "abc"})
	if err != nil || grant.ID != "archive_1" {
		t.Fatalf("granted %+v, %v", grant, err)
	}
	if err := sandbox.CompleteArchive(ctx, grant.ID); err != nil {
		t.Fatal(err)
	}

	want := []string{
		"GET /api/sandboxes/sandbox_1/working-copy-archive Bearer sandbox-token",
		"POST /api/sandboxes/sandbox_1/working-copy-archive Bearer sandbox-token",
		"POST /api/sandboxes/sandbox_1/working-copy-archive/archive_1/complete Bearer sandbox-token",
	}
	if len(seen) != len(want) {
		t.Fatalf("called %v", seen)
	}
	for i := range want {
		if seen[i] != want[i] {
			t.Errorf("call %d was %q, want %q", i, seen[i], want[i])
		}
	}
}

func TestASandboxNeedsAnIdAndAToken(t *testing.T) {
	if _, err := control.ForSandbox("http://localhost", "", "token"); err == nil {
		t.Error("took a sandbox with no id")
	}
	if _, err := control.ForSandbox("http://localhost", "sandbox_1", ""); err == nil {
		t.Error("took a sandbox with no token")
	}
}

func TestASandboxHoldsItselfForTheArchiveOfARun(t *testing.T) {
	var seen []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		seen = append(seen, strings.TrimSpace(r.Method+" "+r.URL.RequestURI()+" "+r.Header.Get("Authorization")+" "+string(body)))
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(server.Close)

	sandbox, err := control.ForSandbox(server.URL, "sandbox_1", "sandbox-token")
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	if err := sandbox.HoldArchiveLease(ctx, "run_1", 2); err != nil {
		t.Fatal(err)
	}
	if err := sandbox.AppendEvents(ctx, "run_1", []protocol.Event{{Seq: 9, Type: protocol.EventStepEnded, Message: "archive"}}); err != nil {
		t.Fatal(err)
	}
	if err := sandbox.AppendEvents(ctx, "run_1", nil); err != nil {
		t.Fatal(err)
	}
	if err := sandbox.ReleaseArchiveLease(ctx, "run_1", 2); err != nil {
		t.Fatal(err)
	}

	want := []string{
		`PUT /api/sandboxes/sandbox_1/archive-leases/run_1 Bearer sandbox-token {"attempt":2}`,
		`POST /api/sandboxes/sandbox_1/archive-leases/run_1/events Bearer sandbox-token {"events":[{"seq":9,"type":"step.ended","at":"0001-01-01T00:00:00Z","message":"archive"}]}`,
		"DELETE /api/sandboxes/sandbox_1/archive-leases/run_1?attempt=2 Bearer sandbox-token",
	}
	if len(seen) != len(want) {
		t.Fatalf("called %v", seen)
	}
	for i := range want {
		if seen[i] != want[i] {
			t.Errorf("call %d was %q, want %q", i, seen[i], want[i])
		}
	}
}

func TestASandboxReportsItsWholePortListWithItsOwnToken(t *testing.T) {
	var method, path, bearer string
	var body []byte
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		method, path, bearer = r.Method, r.URL.Path, r.Header.Get("Authorization")
		body, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(server.Close)

	sandbox, err := control.ForSandbox(server.URL, "sandbox_1", "sandbox-token")
	if err != nil {
		t.Fatal(err)
	}

	if err := sandbox.ReportPorts(context.Background(), []protocol.SandboxPort{{
		Port: 5173, Address: "127.0.0.1", Process: "node", Command: []string{"node", "vite"}, Cwd: "/workspace/app",
	}}); err != nil {
		t.Fatal(err)
	}
	if method != http.MethodPut || path != "/api/sandboxes/sandbox_1/ports" || bearer != "Bearer sandbox-token" {
		t.Fatalf("called %s %s %s", method, path, bearer)
	}
	want := `{"ports":[{"port":5173,"address":"127.0.0.1","process":"node","command":["node","vite"],"cwd":"/workspace/app"}]}`
	if strings.TrimSpace(string(body)) != want {
		t.Fatalf("sent %s", body)
	}

	if err := sandbox.ReportPorts(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(body)) != `{"ports":[]}` {
		t.Fatalf("sent %s for no ports", body)
	}
}

func TestAPortReportToAnUnknownSandboxFails(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	t.Cleanup(server.Close)

	sandbox, err := control.ForSandbox(server.URL, "sandbox_1", "sandbox-token")
	if err != nil {
		t.Fatal(err)
	}
	if err := sandbox.ReportPorts(context.Background(), nil); err == nil {
		t.Fatal("reported to an unknown sandbox")
	}
}
