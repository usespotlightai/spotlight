package session_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

// spending ends one turn that used the main model, and a subagent's model that only the end of the turn names.
func spending(t *testing.T, main, subagent string) string {
	t.Helper()

	script := `#!/usr/bin/env node
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const update = (sessionUpdate, rest) => send({ jsonrpc: "2.0", method: "session/update",
  params: { sessionId: "s", update: { sessionUpdate, ...rest } } });
let buffered = "";
process.stdin.on("data", (chunk) => {
  buffered += chunk.toString();
  const lines = buffered.split("\n");
  buffered = lines.pop();
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 2 } });
    if (msg.method === "session/new") send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "s" } });
    if (msg.method !== "session/prompt") continue;
    update("user_message", { messageId: "u", content: msg.params.prompt });
    send({ jsonrpc: "2.0", id: msg.id, result: { messageId: "u" } });
    update("state_update", { state: "running" });
    const _meta = { "_claude/model": "` + main + `" };
    update("usage_update", { used: 10, size: 200, _meta });
    update("usage_update", { used: 20, size: 200, _meta, cost: { amount: 0.6, currency: "USD" } });
    update("state_update", { state: "idle", stopReason: "end_turn",
      _meta: { quota: { model_usage: [{ model: "` + main + `" }, { model: "` + subagent + `" }] } } });
  }
});
`
	path := filepath.Join(t.TempDir(), "harness")
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func costs(t *testing.T, written *journal) []protocol.Cost {
	t.Helper()

	var found []protocol.Cost
	for _, event := range written.typed(protocol.EventContextChanged) {
		var changed protocol.ContextChanged
		if err := json.Unmarshal(event.Data, &changed); err != nil {
			t.Fatal(err)
		}
		if changed.Cost != nil {
			found = append(found, *changed.Cost)
		}
	}
	return found
}

func TestACostIsAGuessWhenTheHarnessDoesNotKnowThePriceOfAModelItCovers(t *testing.T) {
	asked := filepath.Join(t.TempDir(), "asked")
	knowsOld := []string{"sh", "-c", `echo "$1" >> ` + asked + `; case "$1" in old-*) echo known;; *) echo unknown;; esac`, "probe"}

	for name, tc := range map[string]struct {
		main, subagent string
		probe          []string
		guessed        []bool
	}{
		"every price known":                     {"old-1", "old-2", knowsOld, []bool{false, false}},
		"the main model is new":                 {"new-1", "new-1", knowsOld, []bool{true}},
		"only a subagent's model is new":        {"old-1", "new-1", knowsOld, []bool{false, true}},
		"with a context window and a non-model": {"old-1[1m]", "<synthetic>", knowsOld, []bool{false}},
		"the probe also writes to stderr":       {"old-1", "old-1", []string{"sh", "-c", "echo a warning >&2; echo known"}, []bool{false}},
		"the probe fails":                       {"old-1", "old-1", []string{"false"}, []bool{true}},
		"the probe is missing from the image":   {"old-1", "old-1", []string{"no-such-program"}, []bool{true}},
		"the harness names no model":            {"", "", knowsOld, []bool{true}},
		"the harness has no probe":              {"new-1", "new-1", nil, []bool{false}},
	} {
		t.Run(name, func(t *testing.T) {
			written := run(t, spending(t, tc.main, tc.subagent), func(o *runOptions) {
				o.protocol = "acp/2"
				o.briefing = "do the work"
				o.priceProbe = tc.probe
			})

			var guessed []bool
			for _, cost := range costs(t, written) {
				if cost.Amount != 0.6 {
					t.Errorf("cost %+v, want the amount as the harness reported it", cost)
				}
				guessed = append(guessed, cost.Guessed)
			}
			if fmt.Sprint(guessed) != fmt.Sprint(tc.guessed) {
				t.Errorf("guessed %v, want %v", guessed, tc.guessed)
			}
		})
	}
}
