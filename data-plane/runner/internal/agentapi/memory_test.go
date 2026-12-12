package agentapi_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/agentapi"
)

type rejectedUpstream struct{ message string }

func (r rejectedUpstream) Error() string {
	return "remember: POST /api/runs/run_1/memories: 422: {...}"
}

func (r rejectedUpstream) ClientErrorMessage() (string, bool) { return r.message, true }

func remembering(t *testing.T, remember agentapi.Rememberer) (*agentapi.Server, *[]protocol.RecallRequest) {
	t.Helper()

	server := serve(t)
	var recalled []protocol.RecallRequest
	server.Memories(
		func(_ context.Context, received protocol.RecallRequest) (json.RawMessage, error) {
			recalled = append(recalled, received)
			return json.RawMessage(`[{"key":"delivery/upload-retries"}]`), nil
		},
		remember,
	)

	return server, &recalled
}

func TestCarriesARecallToSpotlight(t *testing.T) {
	server, recalled := remembering(t, nil)

	status, body := postTo(t, server, protocol.AgentAPIRecallPath, server.Token(), `{"words":"upload retries"}`)

	if status != http.StatusOK || body != `[{"key":"delivery/upload-retries"}]` {
		t.Fatalf("status = %d: %s", status, body)
	}
	if len(*recalled) != 1 || (*recalled)[0].Words != "upload retries" {
		t.Errorf("recalled %+v", *recalled)
	}
}

func TestRejectsARecallOfNothing(t *testing.T) {
	server, recalled := remembering(t, nil)

	status, _ := postTo(t, server, protocol.AgentAPIRecallPath, server.Token(), `{"words":"  "}`)

	if status != http.StatusUnprocessableEntity || len(*recalled) != 0 {
		t.Fatalf("status = %d, recalled %+v", status, *recalled)
	}
}

func TestCarriesARecallByKeyToSpotlight(t *testing.T) {
	server, recalled := remembering(t, nil)

	status, _ := postTo(t, server, protocol.AgentAPIRecallPath, server.Token(), `{"key":"delivery/upload-retries"}`)

	if status != http.StatusOK || len(*recalled) != 1 || (*recalled)[0] != (protocol.RecallRequest{Key: "delivery/upload-retries"}) {
		t.Fatalf("status = %d, recalled %+v", status, *recalled)
	}
}

func TestRejectsARecallOfSomethingThatIsNotAKey(t *testing.T) {
	server, recalled := remembering(t, nil)

	status, _ := postTo(t, server, protocol.AgentAPIRecallPath, server.Token(), `{"key":"M-12"}`)

	if status != http.StatusUnprocessableEntity || len(*recalled) != 0 {
		t.Fatalf("status = %d, recalled %+v", status, *recalled)
	}
}

func TestCarriesAMemoryToSpotlight(t *testing.T) {
	var got protocol.RememberRequest
	server, _ := remembering(t, func(_ context.Context, received protocol.RememberRequest) (json.RawMessage, error) {
		got = received
		return json.RawMessage(`{"id":"memory_1"}`), nil
	})

	status, body := postTo(t, server, protocol.AgentAPIRememberPath, server.Token(),
		`{"body":"Retry in the request.","scope":"team","paths":["/w/api/src"]}`)

	if status != http.StatusOK {
		t.Fatalf("status = %d: %s", status, body)
	}
	if got.Body != "Retry in the request." || got.Scope != "team" || len(got.Paths) != 1 {
		t.Errorf("remembered %+v", got)
	}
}

func TestSaysPlainlyWhySpotlightRejectedAMemory(t *testing.T) {
	for _, rejected := range []error{
		rejectedUpstream{message: "An unknown scope, not anywhere"},
		&agentapi.Error{Because: "An unknown scope, not anywhere"},
	} {
		server, _ := remembering(t, func(context.Context, protocol.RememberRequest) (json.RawMessage, error) {
			return nil, rejected
		})

		status, body := postTo(t, server, protocol.AgentAPIRememberPath, server.Token(),
			`{"body":"Something.","scope":"anywhere"}`)

		if status != http.StatusUnprocessableEntity || body != "An unknown scope, not anywhere" {
			t.Errorf("status = %d: %s", status, body)
		}
	}
}

func TestSaysWhenSpotlightCouldNotBeReachedForAMemory(t *testing.T) {
	server, _ := remembering(t, func(context.Context, protocol.RememberRequest) (json.RawMessage, error) {
		return nil, errors.New("connection refused")
	})

	status, body := postTo(t, server, protocol.AgentAPIRememberPath, server.Token(),
		`{"body":"Something."}`)

	if status != http.StatusBadGateway || !strings.Contains(body, "connection refused") {
		t.Errorf("status = %d: %s", status, body)
	}
}

func TestRejectsAMemoryWithoutABody(t *testing.T) {
	server, _ := remembering(t, func(context.Context, protocol.RememberRequest) (json.RawMessage, error) {
		t.Error("remembered anyway")
		return nil, nil
	})

	for _, body := range []string{`{}`, `{"body":"  "}`} {
		if status, _ := postTo(t, server, protocol.AgentAPIRememberPath, server.Token(), body); status != http.StatusUnprocessableEntity {
			t.Errorf("status = %d for %s", status, body)
		}
	}
}

func TestSaysWhenTheRunCannotRemember(t *testing.T) {
	server := serve(t)

	status, _ := postTo(t, server, protocol.AgentAPIRememberPath, server.Token(), `{"body":"x"}`)

	if status != http.StatusNotImplemented {
		t.Fatalf("status = %d, want 501", status)
	}
}

func TestCarriesAProposalToForgetToSpotlight(t *testing.T) {
	server := serve(t)
	var forgotten []protocol.ForgetRequest
	server.Forgetting(func(_ context.Context, received protocol.ForgetRequest) (json.RawMessage, error) {
		forgotten = append(forgotten, received)
		return json.RawMessage(`{"id":"memory_1"}`), nil
	})

	status, body := postTo(t, server, protocol.AgentAPIForgetPath, server.Token(), `{"key":"delivery/upload-retries","because":"Gone."}`)

	if status != http.StatusOK || body != `{"id":"memory_1"}` {
		t.Fatalf("status = %d: %s", status, body)
	}
	if len(forgotten) != 1 || forgotten[0].Key != "delivery/upload-retries" || forgotten[0].Because != "Gone." {
		t.Errorf("forgot %+v", forgotten)
	}
}

func TestRejectsAProposalToForgetWithoutAKeyOrAReason(t *testing.T) {
	server := serve(t)
	called := false
	server.Forgetting(func(context.Context, protocol.ForgetRequest) (json.RawMessage, error) {
		called = true
		return nil, nil
	})

	for _, body := range []string{
		`{"key":"delivery/upload-retries","because":" "}`,
		`{"key":"M-12","because":"Gone."}`,
		`{"because":"Gone."}`,
	} {
		if status, _ := postTo(t, server, protocol.AgentAPIForgetPath, server.Token(), body); status != http.StatusUnprocessableEntity {
			t.Errorf("status = %d for %s", status, body)
		}
	}
	if called {
		t.Error("forgot anyway")
	}
}

func TestAnswersWhatTheTeamRemembersAboutPathsAToolUsed(t *testing.T) {
	server := serve(t)
	server.Touches(func(_ context.Context, paths []string) string {
		return "about " + strings.Join(paths, ",")
	})

	status, body := postTo(t, server, protocol.AgentAPITouchedPath, server.Token(), `{"paths":["/work/api/a.ts"]}`)

	if status != http.StatusOK || body != `{"context":"about /work/api/a.ts"}` {
		t.Fatalf("status = %d: %s", status, body)
	}
}

func TestAnswersNothingAboutPathsInARunThatShowsNoMemories(t *testing.T) {
	server := serve(t)

	status, body := postTo(t, server, protocol.AgentAPITouchedPath, server.Token(), `{"paths":["/work/api/a.ts"]}`)

	if status != http.StatusOK || body != `{"context":""}` {
		t.Fatalf("status = %d: %s", status, body)
	}
}
