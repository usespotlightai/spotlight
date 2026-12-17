package session

import (
	"encoding/json"
	"fmt"
	"strings"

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

// standIn answers a stood-in tool as Spotlight answers it in a live run, and calls nothing.
func standIn(run protocol.Run, name string, input json.RawMessage) (json.RawMessage, error) {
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

	// Shaped as Spotlight's answer to a tool call: the tool's own output, and whose connection it acted with.
	type opened struct {
		URL string `json:"url"`
	}

	return json.Marshal(struct {
		Output   opened `json:"output"`
		ActingAs any    `json:"actingAs"`
	}{Output: opened{URL: fmt.Sprintf("https://github.com/%s/pull/%d", standInRepository(run, asked.Repository), standInPullRequest)}})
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
