package runner

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/localproxy"
)

const socksWithAPassword = "socks5://run:made-up-password@127.0.0.1:1"

func onlyProxies(t *testing.T, named map[string]string) {
	t.Helper()
	before := localproxy.RelayAddressPath
	localproxy.RelayAddressPath = filepath.Join(t.TempDir(), "proxy-relay")
	t.Cleanup(func() { localproxy.RelayAddressPath = before })
	for _, name := range []string{"HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy"} {
		t.Setenv(name, named[name])
	}
}

func TestTheAgentsNetworkOpensOrSaysWhyItCannot(t *testing.T) {
	for name, each := range map[string]struct {
		proxies        map[string]string
		relay, unready bool
	}{
		"no proxy":                             {nil, false, false},
		"a proxy without a password":           {map[string]string{"HTTPS_PROXY": "http://127.0.0.1:1"}, false, false},
		"a proxy with a password":              {map[string]string{"HTTPS_PROXY": madeUpProxy}, true, false},
		"SOCKS with a password":                {map[string]string{"ALL_PROXY": socksWithAPassword}, false, true},
		"SOCKS with one beside one without":    {map[string]string{"ALL_PROXY": socksWithAPassword, "HTTPS_PROXY": "http://127.0.0.1:1"}, false, false},
		"SOCKS with one beside HTTPS with one": {map[string]string{"ALL_PROXY": socksWithAPassword, "HTTPS_PROXY": madeUpProxy}, true, false},
	} {
		t.Run(name, func(t *testing.T) {
			onlyProxies(t, each.proxies)
			if err := os.WriteFile(localproxy.RelayAddressPath, []byte("127.0.0.1:4000"), 0o600); err != nil {
				t.Fatal(err)
			}
			r := runner{log: quiet}
			end := r.openNetwork(context.Background(), nil)
			written, _ := os.ReadFile(localproxy.RelayAddressPath)
			relay := localproxy.RelayAddress()
			end()

			if (r.unready != nil) != each.unready {
				t.Errorf("unready: %v", r.unready)
			}
			if r.unready != nil && (!strings.Contains(r.unready.Error(), "no network") || strings.Contains(r.unready.Error(), "made-up")) {
				t.Errorf("it says %v", r.unready)
			}
			if (r.proxyEnv != nil) != each.relay {
				t.Errorf("the agent gets %v", r.proxyEnv)
			}
			if each.relay && string(written) != relay || !each.relay && len(written) > 0 {
				t.Errorf("wrote down %q for the relay at %s", written, relay)
			}
			if _, err := os.Stat(localproxy.RelayAddressPath); !os.IsNotExist(err) {
				t.Errorf("the address outlives the runner: %v", err)
			}
		})
	}
}

type heard struct {
	mu    sync.Mutex
	calls map[string]string
}

func (h *heard) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	h.mu.Lock()
	h.calls[r.Method+" "+r.URL.Path] += string(body)
	h.mu.Unlock()
	if r.Method == http.MethodGet {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	_, _ = io.WriteString(w, "{}")
}

func (h *heard) said(call string) string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.calls[call]
}

func TestNothingOfTheAgentsStartsWithoutItsNetwork(t *testing.T) {
	marker := filepath.Join(t.TempDir(), "started")
	touches := "touch " + marker
	agent := filepath.Join(t.TempDir(), "agent")
	if err := os.WriteFile(agent, []byte("#!/bin/sh\n"+touches+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	mirrors := t.TempDir()
	run := func(t *testing.T, assigned protocol.Assignment) (*heard, error) {
		t.Helper()
		onlyProxies(t, map[string]string{"ALL_PROXY": socksWithAPassword})
		plane := &heard{calls: map[string]string{}}
		server := httptest.NewServer(plane)
		t.Cleanup(server.Close)
		t.Setenv("SPOTLIGHT_URL", server.URL)
		t.Setenv("SPOTLIGHT_RUN_TOKEN", "")
		t.Setenv("SPOTLIGHT_AGENT_USER", "")
		t.Setenv("SPOTLIGHT_ASSIGNMENT_FILE", assignmentFile(t, assigned))
		t.Setenv("SPOTLIGHT_WORKSPACE", t.TempDir())
		t.Setenv("SPOTLIGHT_MIRRORS", mirrors)
		before, kept := workspaceOpenPath, keptServersPath
		workspaceOpenPath, keptServersPath = filepath.Join(t.TempDir(), "open"), filepath.Join(t.TempDir(), "kept.json")
		t.Cleanup(func() { workspaceOpenPath, keptServersPath = before, kept })
		return plane, runOf(t)
	}

	t.Run("a run", func(t *testing.T) {
		plane, err := run(t, protocol.Assignment{RunnerID: "runner_1", Token: "one-run", Work: protocol.ClaimResponse{
			Kind: protocol.ClaimedRun, Run: &protocol.Run{ID: "run_1", Attempt: 1, Spec: protocol.Spec{Command: protocol.Command{Executable: agent}}},
		}})
		if err != nil {
			t.Fatal(err)
		}
		var done protocol.Completion
		if err := json.Unmarshal([]byte(plane.said("POST /api/runs/run_1/completion")), &done); err != nil {
			t.Fatalf("it reported no end of the run: %v", err)
		}
		if done.Outcome != protocol.CompletionSetupFailed || !strings.Contains(done.Message, "no network") {
			t.Errorf("the run ended with %+v", done)
		}
	})
	t.Run("a warm start", func(t *testing.T) {
		_, err := run(t, protocol.Assignment{SandboxID: "sandbox_a", SandboxToken: "sandbox-token", Work: protocol.ClaimResponse{
			Kind: protocol.ClaimedSandbox, Warm: &protocol.WarmSandbox{Line: "line_1", Base: &protocol.WarmBase{Name: "base-v1"}},
		}})
		if err == nil || !strings.Contains(err.Error(), "could not warm the base") || !strings.Contains(err.Error(), "no network") {
			t.Errorf("got %v", err)
		}
	})
	t.Run("a push diff", func(t *testing.T) {
		plane, err := run(t, protocol.Assignment{RunnerID: "runner_1", Token: "one-run", Work: protocol.ClaimResponse{
			Kind: protocol.ClaimedDiff, Diff: &protocol.PushDiff{DiffID: "diff_1"},
		}})
		if said := plane.said("POST /api/push-diffs/diff_1/failure"); err != nil || !strings.Contains(said, "no network") {
			t.Errorf("it said %q, %v", said, err)
		}
	})
	if _, err := os.Stat(marker); err == nil {
		t.Error("the agent started")
	}
}

func runOf(t *testing.T) error {
	t.Helper()
	return run(nil, "test", nil)
}
