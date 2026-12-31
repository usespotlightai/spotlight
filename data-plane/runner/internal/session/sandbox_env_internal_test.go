package session

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/egresskit/inject"
	"usespotlight.ai/data-plane/protocol"
)

func TestRedactingJSONTouchesOnlyItsStrings(t *testing.T) {
	redactor := inject.NewRedactor(map[string]string{"TINY": "1"})

	got := redactedJSON(redactor, []byte(`{"seq":1,"ids":[1,12345678901234567890],"text":"a1b","1":"x","frame":"{\"key\":\"1\"}"}`))

	var decoded map[string]any
	if err := json.Unmarshal(got, &decoded); err != nil {
		t.Fatalf("no longer JSON: %s: %v", got, err)
	}
	for _, want := range []string{`"seq":1`, `12345678901234567890`, `"text":"aspotlight-egress:TINYb"`, `"spotlight-egress:TINY":"x"`, `{\"key\":\"spotlight-egress:TINY\"}`} {
		if !strings.Contains(string(got), want) {
			t.Errorf("%s does not hold %s", got, want)
		}
	}
}

func TestRedactingLeavesDataWithoutASecretAsItWas(t *testing.T) {
	redactor := inject.NewRedactor(map[string]string{"KEY": "secret-value"})
	data := []byte(`{ "b": 1,  "a": "kept as written" }`)

	if got := redactedJSON(redactor, data); string(got) != string(data) {
		t.Errorf("rewrote %s as %s", data, got)
	}
	if got := redactedJSON(redactor, []byte("plain secret-value")); string(got) != "plain spotlight-egress:KEY" {
		t.Errorf("redacted text as %s", got)
	}
}

func TestWhatGoesToSpotlightBesideTheJournalIsRedacted(t *testing.T) {
	redactor := inject.NewRedactor(map[string]string{"KEY": "secret-value"})
	sent := &sentToSpotlight{}
	journal := redactingJournal{Journal: sent, redactor: redactor}

	_ = journal.Complete(t.Context(), "run_1", protocol.Completion{
		Message:  "failed with secret-value",
		Handover: &protocol.Handover{Next: "secret-value", Note: "secret-value", Suggest: "secret-value"},
	})
	_, _ = journal.AskPermission(t.Context(), "run_1", protocol.PermissionRequest{Title: "curl secret-value", Input: json.RawMessage(`{"command":"curl secret-value"}`)})
	_, _ = journal.Remember(t.Context(), "run_1", protocol.RememberRequest{Body: "the key is secret-value"})
	_, _ = journal.ReplyToReviewComment(t.Context(), "run_1", protocol.ReviewCommentReply{Body: "used secret-value"})
	_, _ = journal.RecallMemories(t.Context(), "run_1", "where secret-value is")
	_, _ = journal.RecallMemory(t.Context(), "run_1", "secret-value")
	_, _ = journal.Trace(t.Context(), "run_1", "secret-value")
	_, _ = journal.History(t.Context(), "run_1", protocol.HistoryRequest{
		Station: "secret-value", Line: "secret-value", Fingerprint: "secret-value", Outcome: "secret-value", Since: "secret-value",
	})
	_, _ = journal.UseTool(t.Context(), "run_1", "pull-request", json.RawMessage(`{"body":"secret-value"}`))
	diff := "+KEY=secret-value"
	_ = journal.GenerateChangeStack(t.Context(), "run_1", protocol.ChangeStackGenerationRequest{Diff: &diff, Repository: "web"})
	_, _ = journal.ProposeCandidate(t.Context(), "run_1", protocol.CandidateProposal{
		Name: "secret-value", Hypothesis: "secret-value", Station: json.RawMessage(`{"briefing":"secret-value"}`),
	})
	_, _ = journal.RecordCause(t.Context(), "run_1", protocol.CauseRecord{Cause: "secret-value", Evidence: "secret-value", Suggestion: "secret-value"})

	encoded, _ := json.Marshal(sent)
	if strings.Contains(string(encoded), "secret-value") || strings.Count(string(encoded), "spotlight-egress:KEY") != 24 {
		t.Errorf("sent %s", encoded)
	}
}

type sentToSpotlight struct {
	Journal
	Completed  protocol.Completion
	Asked      protocol.PermissionRequest
	Remembered protocol.RememberRequest
	Replied    protocol.ReviewCommentReply
	Recalled   string
	Memory     string
	Traced     string
	Read       protocol.HistoryRequest
	ToolInput  string
	Diff       string
	Proposed   protocol.CandidateProposal
	Caused     protocol.CauseRecord
}

func (s *sentToSpotlight) RecallMemory(_ context.Context, _, key string) (json.RawMessage, error) {
	s.Memory = key
	return nil, nil
}

func (s *sentToSpotlight) Trace(_ context.Context, _, taskID string) (json.RawMessage, error) {
	s.Traced = taskID
	return nil, nil
}

func (s *sentToSpotlight) History(_ context.Context, _ string, request protocol.HistoryRequest) (json.RawMessage, error) {
	s.Read = request
	return nil, nil
}

func (s *sentToSpotlight) RecallMemories(_ context.Context, _, words string) (json.RawMessage, error) {
	s.Recalled = words
	return nil, nil
}

func (s *sentToSpotlight) UseTool(_ context.Context, _, _ string, input json.RawMessage) (json.RawMessage, error) {
	s.ToolInput = string(input)
	return nil, nil
}

func (s *sentToSpotlight) GenerateChangeStack(
	_ context.Context, _ string, request protocol.ChangeStackGenerationRequest,
) error {
	s.Diff = *request.Diff
	return nil
}

func (s *sentToSpotlight) ProposeCandidate(_ context.Context, _ string, proposal protocol.CandidateProposal) (json.RawMessage, error) {
	s.Proposed = proposal
	return nil, nil
}

func (s *sentToSpotlight) RecordCause(_ context.Context, _ string, record protocol.CauseRecord) (json.RawMessage, error) {
	s.Caused = record
	return nil, nil
}

func (s *sentToSpotlight) Complete(_ context.Context, _ string, done protocol.Completion) error {
	s.Completed = done
	return nil
}

func (s *sentToSpotlight) AskPermission(_ context.Context, _ string, asked protocol.PermissionRequest) (protocol.PermissionResponse, error) {
	s.Asked = asked
	return protocol.PermissionResponse{}, nil
}

func (s *sentToSpotlight) Remember(_ context.Context, _ string, remembered protocol.RememberRequest) (json.RawMessage, error) {
	s.Remembered = remembered
	return nil, nil
}

func (s *sentToSpotlight) ReplyToReviewComment(_ context.Context, _ string, reply protocol.ReviewCommentReply) (protocol.ReviewCommentReplied, error) {
	s.Replied = reply
	return protocol.ReviewCommentReplied{}, nil
}

func TestAChangeWithASecretNamesTheStandInsInItsDiff(t *testing.T) {
	redactor := inject.NewRedactor(map[string]string{"KEY": "secret-value", "OTHER": "elsewhere"})
	sent := &handedToSpotlight{}
	journal := redactingJournal{Journal: sent, redactor: redactor}
	named, clean := "+a=secret-value\n+b=secret-value\n", "+a=spotlight-egress:KEY\n"

	for _, diff := range []*string{&named, &clean, nil} {
		_ = journal.GenerateChangeStack(t.Context(), "run_1", protocol.ChangeStackGenerationRequest{Attempt: 1, Diff: diff})
	}

	redacted := "+a=spotlight-egress:KEY\n+b=spotlight-egress:KEY\n"
	want := []protocol.ChangeStackGenerationRequest{
		{Attempt: 1, Diff: &redacted, Redacted: []string{"spotlight-egress:KEY"}},
		{Attempt: 1, Diff: &clean},
		{Attempt: 1},
	}
	if !reflect.DeepEqual(sent.handed, want) {
		t.Errorf("handed over %+v", sent.handed)
	}
}

type handedToSpotlight struct {
	Journal
	handed []protocol.ChangeStackGenerationRequest
}

func (h *handedToSpotlight) GenerateChangeStack(
	_ context.Context, _ string, request protocol.ChangeStackGenerationRequest,
) error {
	h.handed = append(h.handed, request)
	return nil
}

func TestARedactedChangeNoLongerAppliesWhereASecretIsInItsContext(t *testing.T) {
	dir := t.TempDir()
	git := func(input string, args ...string) (string, error) {
		command := exec.CommandContext(t.Context(), "git", append([]string{"-C", dir}, args...)...)
		command.Stdin = strings.NewReader(input)
		output, err := command.CombinedOutput()
		return string(output), err
	}
	write := func(text string) {
		if err := os.WriteFile(filepath.Join(dir, "config.env"), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	redactor := inject.NewRedactor(map[string]string{"KEY": "secret-value"})

	_, _ = git("", "init", "--quiet")
	write("KEY=secret-value\nRETRIES=1\n")
	_, _ = git("", "add", ".")
	write("KEY=secret-value\nRETRIES=2\n")
	diff, _ := git("", "diff")
	_, _ = git("", "checkout", "--", ".")

	if output, err := git(diff, "apply", "--check"); err != nil {
		t.Fatalf("the change itself does not apply: %s", output)
	}
	redacted, _ := redactor.Swapped(diff)
	if output, err := git(redacted, "apply", "--check"); err == nil || !strings.Contains(output, "patch does not apply") {
		t.Errorf("applied the redacted change: %v, %s", err, output)
	}
}

func TestARedactedErrorStillSaysTheRunWasLost(t *testing.T) {
	redactor := inject.NewRedactor(map[string]string{"KEY": "secret-value"})
	lost := fmt.Errorf("setup printed secret-value: %w", &LeaseLostError{cause: errors.New("taken")})

	redacted := redactedError(redactor, lost)
	if !RunLost(redacted) || strings.Contains(redacted.Error(), "secret-value") {
		t.Errorf("redacted %q, lost %t", redacted, RunLost(redacted))
	}
	if RunLost(redactedError(redactor, errors.New("secret-value"))) {
		t.Error("a redacted error that lost nothing says the run was lost")
	}
}

type forgottenBySpotlight struct {
	Journal
	forgotten protocol.ForgetRequest
}

func (f *forgottenBySpotlight) Forget(_ context.Context, _ string, forgotten protocol.ForgetRequest) (json.RawMessage, error) {
	f.forgotten = forgotten
	return nil, nil
}

func TestTheReasonToForgetAMemoryIsRedacted(t *testing.T) {
	sent := &forgottenBySpotlight{}
	journal := redactingJournal{Journal: sent, redactor: inject.NewRedactor(map[string]string{"KEY": "secret-value"})}

	_, _ = journal.Forget(t.Context(), "run_1", protocol.ForgetRequest{
		Key: "delivery/upload-retries", Because: "it said secret-value", Answer: "secret-value",
	})

	want := protocol.ForgetRequest{Key: "delivery/upload-retries", Because: "it said spotlight-egress:KEY", Answer: "spotlight-egress:KEY"}
	if sent.forgotten != want {
		t.Errorf("sent %+v", sent.forgotten)
	}
}

func TestWhatAMemoryNamesIsRedacted(t *testing.T) {
	sent := &sentToSpotlight{}
	journal := redactingJournal{Journal: sent, redactor: inject.NewRedactor(map[string]string{"KEY": "secret-value"})}

	_, _ = journal.Remember(t.Context(), "run_1", protocol.RememberRequest{
		Body: "x", Answer: "secret-value", Replaces: "secret-value", Beside: []string{"queues", "secret-value"},
	})

	got := sent.Remembered
	if got.Answer != "spotlight-egress:KEY" || got.Replaces != "spotlight-egress:KEY" ||
		!slices.Equal(got.Beside, []string{"queues", "spotlight-egress:KEY"}) {
		t.Errorf("sent %+v", got)
	}
}
