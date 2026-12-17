package session

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func replayOpeningPullRequests(checkouts ...protocol.CheckoutHead) protocol.Run {
	return protocol.Run{Spec: protocol.Spec{
		Handover: protocol.HandoverSpec{Options: []string{"done"}, OwesPullRequest: true},
		Manifest: []protocol.ToolManifest{
			{Name: protocol.PullRequestTool, StandIn: true},
			{Name: "issues", Integration: "linear"},
		},
		Replay: &protocol.Replay{Checkouts: checkouts},
	}}
}

func TestAReplayStandsInForItsPullRequestTool(t *testing.T) {
	run := replayOpeningPullRequests(protocol.CheckoutHead{Path: "widgets", Commit: "abc", Repository: "acme/widgets"})

	if got := stoodInTools(run); !slices.Equal(got, []string{protocol.PullRequestTool}) {
		t.Fatalf("stood-in tools = %v, want only the pull-request tool", got)
	}

	answer, err := newStandIns(run).answer(protocol.PullRequestTool, json.RawMessage(`{"title":"api: add GET /healthz","body":"Adds it."}`))
	if err != nil {
		t.Fatal(err)
	}
	// Shaped as Spotlight answers the call in a live run, so the agent reads the same answer.
	if string(answer) != `{"output":{"url":"https://github.com/acme/widgets/pull/0"},"actingAs":null}` {
		t.Fatalf("answer = %s, want the stand-in pull request of acme/widgets", answer)
	}
}

func TestAReplayOwesThePullRequestTheRunItReplaysOwed(t *testing.T) {
	if !owesPullRequest(replayOpeningPullRequests()) {
		t.Fatal("a replay whose order owes a pull request must refuse done until the agent opens it, as the live run did")
	}
}

func TestOnlyAReplayStandsInForATool(t *testing.T) {
	run := replayOpeningPullRequests()
	run.Spec.Replay = nil

	if got := stoodInTools(run); len(got) != 0 {
		t.Fatalf("a run that is not a replay stood in for %v; it must call Spotlight", got)
	}
}

func TestTheStandInPullRequestIsForTheRepositoryAsked(t *testing.T) {
	run := replayOpeningPullRequests(
		protocol.CheckoutHead{Path: "widgets", Repository: "acme/widgets"},
		protocol.CheckoutHead{Path: "gadgets", Repository: "acme/gadgets"},
	)

	for _, asked := range []string{"gadgets", "acme/gadgets", "ACME/Gadgets"} {
		answer, err := newStandIns(run).answer(protocol.PullRequestTool, json.RawMessage(`{"title":"web: x","repository":"`+asked+`"}`))
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(answer), "acme/gadgets/pull/0") {
			t.Fatalf("asked for %q, answered %s", asked, answer)
		}
	}
}

func TestTheStandInRefusesWhatSpotlightRefuses(t *testing.T) {
	run := replayOpeningPullRequests(protocol.CheckoutHead{Path: "widgets", Repository: "acme/widgets"})

	if _, err := newStandIns(run).answer(protocol.PullRequestTool, json.RawMessage(`{"body":"no title"}`)); err == nil {
		t.Fatal("a pull request with no title opened")
	}
	if _, err := newStandIns(run).answer("issues", json.RawMessage(`{}`)); err == nil {
		t.Fatal("a replay answered a tool it has no stand-in for")
	}
}

func TestTheStandInOpensThePullRequestOncePerRunAsSpotlightDoes(t *testing.T) {
	run := replayOpeningPullRequests(protocol.CheckoutHead{Path: "widgets", Repository: "acme/widgets"})
	standingIn := newStandIns(run)

	first, err := standingIn.answer(protocol.PullRequestTool, json.RawMessage(`{"title":"api: x","body":"Adds it."}`))
	if err != nil {
		t.Fatal(err)
	}
	again, err := standingIn.answer(protocol.PullRequestTool, json.RawMessage(`{"body":"Adds it.", "title":"api: x"}`))
	if err != nil || string(again) != string(first) {
		t.Fatalf("the same call again answered %s, %v; want the first answer %s", again, err, first)
	}

	_, err = standingIn.answer(protocol.PullRequestTool, json.RawMessage(`{"title":"api: y"}`))
	want := `This run already used pull-request, with other inputs, so Spotlight sent nothing this time. It answered then: {"url":"https://github.com/acme/widgets/pull/0"}`
	if err == nil || err.Error() != want {
		t.Fatalf("a second pull request with other inputs answered %v; want Spotlight's refusal %q", err, want)
	}
}
