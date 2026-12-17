package session

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"sync"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/agentapi"
)

// standInPullRequest is the number of the pull request a replay's stand-in opens. GitHub numbers from 1, so the
// address can never name a real pull request.
const standInPullRequest = 0

// stoodInTools are the tools of a replay that its runner answers itself: a replay must have no effect outside its
// sandbox, yet an agent whose pull request fails to open goes on differently from the live run whose did (R11-P1-90).
func stoodInTools(run protocol.Run) []string {
	if !replays(run) {
		return nil
	}

	var names []string
	for _, tool := range run.Spec.Manifest {
		if tool.StandIn {
			names = append(names, tool.Name)
		}
	}

	return names
}

// standIns answers a replay's stood-in tools as Spotlight answers them in a live run, and calls nothing. Like the
// live tool, the pull request opens once per run: the same call again gets the same answer, and a call with other
// inputs is refused.
type standIns struct {
	run protocol.Run

	mu       sync.Mutex
	answered map[string]standInAnswer
}

type standInAnswer struct {
	request json.RawMessage
	output  json.RawMessage
}

// alreadyUsedShown is how much of the earlier answer Spotlight's refusal shows.
const alreadyUsedShown = 500

func newStandIns(run protocol.Run) *standIns {
	return &standIns{run: run, answered: map[string]standInAnswer{}}
}

func (s *standIns) answer(name string, input json.RawMessage) (json.RawMessage, error) {
	if name != protocol.PullRequestTool {
		return nil, &agentapi.Error{Because: fmt.Sprintf("a replay cannot call %s: it has no effect outside Spotlight", name)}
	}

	var asked struct {
		Title      string `json:"title"`
		Repository string `json:"repository"`
	}
	if err := json.Unmarshal(input, &asked); err != nil {
		return nil, &agentapi.Error{Because: "unreadable input: hand the tool JSON"}
	}
	if strings.TrimSpace(asked.Title) == "" {
		return nil, &agentapi.Error{Because: "pull-request needs its input title"}
	}
	request, err := canonicalJSON(input)
	if err != nil {
		return nil, &agentapi.Error{Because: "unreadable input: hand the tool JSON"}
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if earlier, ok := s.answered[name]; ok {
		if !bytes.Equal(earlier.request, request) {
			return nil, &agentapi.Error{Because: alreadyUsed(name, earlier.output)}
		}
		return answered(earlier.output)
	}

	output, err := json.Marshal(struct {
		URL string `json:"url"`
	}{URL: fmt.Sprintf("https://github.com/%s/pull/%d", standInRepository(s.run, asked.Repository), standInPullRequest)})
	if err != nil {
		return nil, err
	}
	s.answered[name] = standInAnswer{request: request, output: output}

	return answered(output)
}

// answered is shaped as Spotlight's answer to a tool call: the tool's own output, and whose connection it acted with.
func answered(output json.RawMessage) (json.RawMessage, error) {
	return json.Marshal(struct {
		Output   json.RawMessage `json:"output"`
		ActingAs any             `json:"actingAs"`
	}{Output: output})
}

// alreadyUsed is Spotlight's refusal of a once-per-run tool called again with other inputs.
func alreadyUsed(name string, earlier json.RawMessage) string {
	shown := string(earlier)
	if len(shown) > alreadyUsedShown {
		shown = shown[:alreadyUsedShown] + "…"
	}
	return fmt.Sprintf("This run already used %s, with other inputs, so Spotlight sent nothing this time. It answered then: %s", name, shown)
}

func canonicalJSON(raw json.RawMessage) (json.RawMessage, error) {
	var value any
	if err := json.Unmarshal(raw, &value); err != nil {
		return nil, err
	}
	return json.Marshal(value)
}

// standInRepository is the repository the pull request is asked for, by owner/name or by its name alone, or the
// replay's first one.
func standInRepository(run protocol.Run, asked string) string {
	asked = strings.Trim(strings.TrimSpace(asked), "/")

	var known []string
	for _, checkout := range run.Spec.Replay.Checkouts {
		switch {
		case checkout.Repository != "":
			known = append(known, checkout.Repository)
		case checkout.Path != "":
			known = append(known, checkout.Path)
		}
	}

	for _, repository := range known {
		if asked != "" && (strings.EqualFold(repository, asked) || strings.HasSuffix(strings.ToLower(repository), "/"+strings.ToLower(asked))) {
			return repository
		}
	}
	if asked != "" && strings.Contains(asked, "/") {
		return asked
	}
	if len(known) > 0 {
		return known[0]
	}
	if asked != "" {
		return asked
	}

	return "repository"
}
