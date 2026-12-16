package session_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func askingTwice(t *testing.T) string {
	t.Helper()

	script := filepath.Join(t.TempDir(), "ask.js")
	body := `
const ask = async () => {
  const answer = await fetch(process.env.SPOTLIGHT_AGENT_API_URL, {
    method: "POST",
    headers: { Authorization: "Bearer " + process.env.SPOTLIGHT_AGENT_API_TOKEN },
    body: JSON.stringify({ next: "review", suggest: "done", note: "Approved. Please open the pull request." }),
  });
  return (answer.status + " " + (await answer.text())).trim();
};
(async () => {
  const results = [await ask(), await ask()];
  process.stdout.write(results.join("\n"));
})();
`
	if err := os.WriteFile(script, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}

	return harness(t, "output = JSON.stringify(msg.params.prompt) + \"\\n\" + execSync(\"node "+script+"\").toString();", "end_turn")
}

func resumedOnAnAnswer(o *runOptions) {
	o.resume = protocol.Resume{SessionID: "session_known", ResumeSession: true}
	o.messages = [][]protocol.Message{{{Position: 1, Body: "Good, finish it."}}}
}

func TestAResumedRunThatOwesItsPullRequestIsToldTheToolAndAsksAPersonOnlyOnceRefusedWithTheTaskHasNoPullRequest(t *testing.T) {
	lines := strings.Split(agentOutput(t, run(t, askingTwice(t), openingPullRequests, resumedOnAnAnswer)), "\n")
	if len(lines) != 3 {
		t.Fatalf("the agent wrote %q", lines)
	}

	if told := lines[0]; !strings.Contains(told, "spotlight tools call pull-request") || !strings.Contains(told, "Good, finish it.") {
		t.Errorf("the resumed run was told %s", told)
	}
	if refused := lines[1]; !strings.HasPrefix(refused, "422 the task has no pull request") || !strings.Contains(refused, "spotlight tools call pull-request") {
		t.Errorf("the first ask got %q", refused)
	}
	if asked := lines[2]; asked != "204" {
		t.Errorf("the ask after the refusal got %q", asked)
	}
}

func TestAResumedRunWhosePullRequestIsOpenIsNeitherToldNorRefused(t *testing.T) {
	lines := strings.Split(agentOutput(t, run(t, askingTwice(t), openingPullRequests, resumedOnAnAnswer,
		func(o *runOptions) { o.owesPR = false })), "\n")
	if len(lines) != 3 {
		t.Fatalf("the agent wrote %q", lines)
	}

	if told := lines[0]; strings.Contains(told, "pull request") {
		t.Errorf("the resumed run was told %s", told)
	}
	if asked := lines[1]; asked != "204" {
		t.Errorf("the first ask got %q", asked)
	}
}

func TestAResumedRunIsRefusedOnceTheAskAPersonJustAnswered(t *testing.T) {
	lines := strings.Split(agentOutput(t, run(t, askingTwice(t), resumedOnAnAnswer, func(o *runOptions) {
		o.handover = []string{"done", "review"}
		o.resume.Asked = &protocol.Ask{Next: "review", Suggest: "done", Note: "Approved. Please open the pull request."}
	})), "\n")
	if len(lines) != 3 {
		t.Fatalf("the agent wrote %q", lines)
	}

	if refused := lines[1]; !strings.HasPrefix(refused, "422 a person already answered this ask") {
		t.Errorf("the repeated ask got %q", refused)
	}
	if asked := lines[2]; asked != "204" {
		t.Errorf("the ask after the refusal got %q", asked)
	}
}
