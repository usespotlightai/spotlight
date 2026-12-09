package host

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"usespotlight.ai/data-plane/host/internal/config"
	"usespotlight.ai/data-plane/host/internal/pool"
	"usespotlight.ai/data-plane/protocol"
)

type basePlane struct {
	mu      sync.Mutex
	ordered []protocol.BaseBuildRequest
	auth    []string
	reads   int
	refuse  string
	answers []protocol.BaseBuild
}

func (p *basePlane) serve(w http.ResponseWriter, r *http.Request) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.auth = append(p.auth, r.Header.Get("Authorization"))

	switch {
	case r.Method == http.MethodPost && r.URL.Path == "/api/hosts/bases" && p.refuse != "":
		w.WriteHeader(http.StatusUnprocessableEntity)
		_ = json.NewEncoder(w).Encode(map[string]any{"statusCode": 422, "message": p.refuse, "error": "Unprocessable Entity"})
	case r.Method == http.MethodPost && r.URL.Path == "/api/hosts/bases":
		var order protocol.BaseBuildRequest
		_ = json.NewDecoder(r.Body).Decode(&order)
		p.ordered = append(p.ordered, order)
		w.WriteHeader(http.StatusAccepted)
		_ = json.NewEncoder(w).Encode(protocol.BaseBuild{ID: "sandbox_b", Name: order.Name, From: order.From, State: protocol.BaseBuilding})
	case r.Method == http.MethodGet && r.URL.Path == "/api/hosts/bases/sandbox_b":
		answer := protocol.BaseBuild{ID: "sandbox_b", Name: "base-v1", State: protocol.BaseBuilding}
		if p.reads < len(p.answers) {
			answer = p.answers[p.reads]
		}
		p.reads++
		_ = json.NewEncoder(w).Encode(answer)
	default:
		http.NotFound(w, r)
	}
}

func basesAt(t *testing.T, plane *basePlane) *pool.Client {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(plane.serve))
	t.Cleanup(server.Close)
	settled(t, "")

	cfg, err := config.Parse("dev", map[string]string{"SPOTLIGHT_URL": server.URL, "SPOTLIGHT_POOL_TOKEN": "pool-token"})
	if err != nil {
		t.Fatal(err)
	}
	builds, err := pool.New(cfg.URL, cfg.Credential(), "host_1")
	if err != nil {
		t.Fatal(err)
	}
	return builds
}

func TestWaitsForTheBaseAndPrintsItsStepsAndTheTerraformLine(t *testing.T) {
	building := protocol.BaseBuild{ID: "sandbox_b", Name: "base-v1", State: protocol.BaseBuilding}
	plane := &basePlane{answers: []protocol.BaseBuild{building, {
		ID: "sandbox_b", Name: "base-v1", From: "base-v0", State: protocol.BaseBuilt,
		Timings: &protocol.BaseTimings{OpenMs: 1200, WarmMs: 723_000, SnapshotMs: 241_000, CloseMs: 2000},
	}}}
	builds := basesAt(t, plane)
	var out bytes.Buffer

	order := protocol.BaseBuildRequest{Line: "acme/delivery", Name: "base-v1", From: "base-v0"}
	if err := orderBase(context.Background(), &out, builds, order, time.Minute, time.Millisecond); err != nil {
		t.Fatal(err)
	}

	want := `Ordered base base-v1 of acme/delivery from base base-v0. A host of this pool or trust builds it. This waits up to 1m.
  Open      1.2s
  Warm      12m3s
  Snapshot  4m1s
  Close     2s
Built base base-v1. To start the working copies of the pool or trust from it, set in Terraform:
  base = "base-v1"
`
	if out.String() != want {
		t.Errorf("printed:\n%s\nwant:\n%s", out.String(), want)
	}
	if len(plane.ordered) != 1 || plane.ordered[0] != order || plane.reads != 2 || plane.auth[0] != "Bearer pool-token" {
		t.Errorf("ordered %+v, read %d times, as %q", plane.ordered, plane.reads, plane.auth)
	}
}

func TestSaysWhySpotlightRefusedTheBase(t *testing.T) {
	plane := &basePlane{refuse: "The pool keeps no working copies in a store, so it has no base to build."}
	builds := basesAt(t, plane)
	var out bytes.Buffer

	err := orderBase(context.Background(), &out, builds, protocol.BaseBuildRequest{Line: "acme/delivery", Name: "base-v1"}, time.Minute, time.Millisecond)
	if err == nil || err.Error() != plane.refuse {
		t.Errorf("error %v", err)
	}
	if out.Len() != 0 {
		t.Errorf("printed %q", out.String())
	}
}

func TestSaysWhyTheBaseFailed(t *testing.T) {
	plane := &basePlane{answers: []protocol.BaseBuild{{
		ID: "sandbox_b", Name: "base-v1", State: protocol.BaseFailed,
		Error:   "Host build-box: setup failed for web: exit status 3",
		Timings: &protocol.BaseTimings{OpenMs: 900, WarmMs: 61_000},
	}}}
	builds := basesAt(t, plane)
	var out bytes.Buffer

	err := orderBase(context.Background(), &out, builds, protocol.BaseBuildRequest{Line: "acme/delivery", Name: "base-v1"}, time.Minute, time.Millisecond)
	if err == nil || err.Error() != "base base-v1 was not built. Host build-box: setup failed for web: exit status 3" {
		t.Errorf("error %v", err)
	}
	if !strings.Contains(out.String(), "an empty working copy") || !strings.Contains(out.String(), "  Warm      1m1s\n") ||
		strings.Contains(out.String(), "Snapshot") || strings.Contains(out.String(), "base = ") {
		t.Errorf("printed %q", out.String())
	}
}

func TestStopsWaitingForTheBaseAfterTheWait(t *testing.T) {
	builds := basesAt(t, &basePlane{})
	var out bytes.Buffer

	err := orderBase(context.Background(), &out, builds, protocol.BaseBuildRequest{Line: "acme/delivery", Name: "base-v1"}, 30*time.Millisecond, time.Millisecond)
	if err == nil || err.Error() != "base base-v1 did not finish within 30ms" {
		t.Errorf("error %v", err)
	}
}

func TestWaitsLongerThanTheControlPlaneTakesToEndABuild(t *testing.T) {
	if baseWait <= protocol.BaseClaimWindow+protocol.BaseBuildWindow {
		t.Errorf("waits %s, so it can give up on a build the control plane has not ended", baseWait)
	}
}

func TestOrdersABaseFromAComputerWithNoHostState(t *testing.T) {
	var path, auth string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path, auth = r.URL.Path, r.Header.Get("Authorization")
		w.WriteHeader(http.StatusAccepted)
		_ = json.NewEncoder(w).Encode(protocol.BaseBuild{ID: "sandbox_b", Name: "base-v1", State: protocol.BaseBuilt})
	}))
	t.Cleanup(server.Close)
	settled(t, "SPOTLIGHT_URL="+server.URL+"\nSPOTLIGHT_POOL_TOKEN=spl_0123456789abcd\n")

	if err := buildBase("dev", []string{"base-v1", "--line", "acme/delivery"}); err != nil {
		t.Fatal(err)
	}
	if path != "/api/hosts/bases" || auth != "Bearer spl_0123456789abcd" {
		t.Errorf("sent %s as %q", path, auth)
	}
}
