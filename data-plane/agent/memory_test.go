package agent

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/help"
	"usespotlight.ai/data-plane/protocol"
)

type memoryChannel struct {
	recalled   []protocol.RecallRequest
	remembered []protocol.RememberRequest
}

func remembering(t *testing.T, rejecting error, draft protocol.MemoryDraft) *memoryChannel {
	t.Helper()
	return rememberingFrom(t, rejecting, draft, true)
}

func rememberingFrom(t *testing.T, rejecting error, draft protocol.MemoryDraft, knowsReplaces bool) *memoryChannel {
	t.Helper()

	server, err := serveHandover([]string{"spec"}, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	seen := &memoryChannel{}
	repository := "acme/api"
	memory := protocol.Memory{
		RevisionID: "revision_1", SetID: "set_1", Key: "delivery/upload-retries",
		Body:    "Uploads retry in the request,\nnot from a queue.\n",
		Content: "---\nrepository: acme/api\npaths:\n  - src/uploads\n---\nUploads retry in the request,\nnot from a queue.\n",
		Scope:   "line", Repository: &repository, Paths: []string{"src/uploads"},
		StoodFrom: "2026-12-01T09:00:00.000Z", Runs: 4,
	}

	server.Memories(
		func(received protocol.RecallRequest) (json.RawMessage, error) {
			seen.recalled = append(seen.recalled, received)
			if received.Key != "" {
				return json.Marshal(memory)
			}
			if received.Words == "nothing" {
				return json.Marshal([]protocol.Memory{})
			}
			return json.Marshal([]protocol.Memory{memory})
		},
		func(received protocol.RememberRequest) (json.RawMessage, error) {
			if rejecting != nil {
				return nil, rejecting
			}
			seen.remembered = append(seen.remembered, received)
			scope := received.Scope
			if scope == "" {
				scope = "line"
			}
			proposed := protocol.ProposedMemory{
				ID: "memory_1", Body: received.Body, State: "proposed", Scope: scope, Paths: []string{}, Draft: draft,
			}
			if knowsReplaces {
				proposed.Replaces = received.Replaces
			}
			return json.Marshal(proposed)
		},
	)

	t.Setenv(protocol.AgentAPIURLVar, server.URL())
	t.Setenv(protocol.AgentAPITokenVar, server.Token())

	return seen
}

func writableDraft() protocol.MemoryDraft {
	file := "memory/core/delivery/upload-retries.md"
	return protocol.MemoryDraft{
		Key:      "delivery/upload-retries",
		Folder:   &protocol.MemoryFolder{Repository: "acme/handbook", Path: "memory/core/delivery"},
		File:     &file,
		Writable: true,
	}
}

func TestARecallArgumentIsAKeyOnlyWhenItHasASlashAndTheShapeOfAKey(t *testing.T) {
	for words, want := range map[string]protocol.RecallRequest{
		"delivery/upload-retries":                {Key: "delivery/upload-retries"},
		"delivery/implementation/upload-retries": {Key: "delivery/implementation/upload-retries"},
		"upload-retries":                         {Words: "upload-retries"},
		"upload retries":                         {Words: "upload retries"},
		"src/uploads/retry.ts":                   {Words: "src/uploads/retry.ts"},
		"a/b/c/d":                                {Words: "a/b/c/d"},
		"Delivery/Upload-Retries":                {Words: "Delivery/Upload-Retries"},
		"delivery/":                              {Words: "delivery/"},
		"M-12":                                   {Words: "M-12"},
	} {
		if got := recallRequest(words); got != want {
			t.Errorf("%q asked %+v, want %+v", words, got, want)
		}
	}
}

func TestRecallSearchesByWordsAndShowsEachMemoryBriefly(t *testing.T) {
	seen := remembering(t, nil, protocol.MemoryDraft{})
	out := new(bytes.Buffer)

	if err := run([]string{"recall", "upload", "retries"}, strings.NewReader(""), out); err != nil {
		t.Fatalf("run: %v", err)
	}

	if len(seen.recalled) != 1 || seen.recalled[0] != (protocol.RecallRequest{Words: "upload retries"}) {
		t.Fatalf("received %+v", seen.recalled)
	}
	want := "delivery/upload-retries\n" +
		"  Uploads retry in the request, not from a queue.\n" +
		"  Applies to the line, in acme/api at src/uploads.\n" +
		"\n" +
		"Read one in full with: spotlight recall <key>\n"
	if out.String() != want {
		t.Errorf("output %q", out.String())
	}
}

func TestRecallSaysSoWhenNothingMatches(t *testing.T) {
	remembering(t, nil, protocol.MemoryDraft{})
	out := new(bytes.Buffer)

	if err := run([]string{"recall", "nothing"}, strings.NewReader(""), out); err != nil {
		t.Fatalf("run: %v", err)
	}

	if !strings.Contains(out.String(), "remembers nothing") {
		t.Errorf("output %q", out.String())
	}
}

func TestRecallByKeyShowsTheMemoryInFull(t *testing.T) {
	seen := remembering(t, nil, protocol.MemoryDraft{})
	out := new(bytes.Buffer)

	if err := run([]string{"recall", "delivery/upload-retries"}, strings.NewReader(""), out); err != nil {
		t.Fatalf("run: %v", err)
	}

	if len(seen.recalled) != 1 || seen.recalled[0] != (protocol.RecallRequest{Key: "delivery/upload-retries"}) {
		t.Fatalf("received %+v", seen.recalled)
	}
	want := "delivery/upload-retries\n\n" +
		"Uploads retry in the request,\nnot from a queue.\n\n" +
		"Applies to the line, in acme/api at src/uploads.\n" +
		"It stands since 2026-12-01.\n" +
		"Its file is .spotlight/memory/delivery/upload-retries.md.\n"
	if out.String() != want {
		t.Errorf("output %q", out.String())
	}
}

func TestRememberSendsTheBodyScopeAndAbsolutePaths(t *testing.T) {
	seen := remembering(t, nil, writableDraft())
	out := new(bytes.Buffer)
	dir := t.TempDir()
	t.Chdir(dir)

	err := run([]string{
		"remember", "--body", "-", "--scope", "team",
		"--path", "api/src/uploads", "--path", "web",
	}, strings.NewReader("Retry in the request.\n"), out)
	if err != nil {
		t.Fatalf("run: %v", err)
	}

	resolved, _ := filepath.EvalSymlinks(dir)
	working, _ := os.Getwd()
	if len(seen.remembered) != 1 {
		t.Fatalf("remembered %+v", seen.remembered)
	}
	got := seen.remembered[0]
	if got.Body != "Retry in the request." || got.Scope != "team" || got.Cwd != working {
		t.Errorf("remembered %+v", got)
	}
	if len(got.Paths) != 2 || !filepath.IsAbs(got.Paths[0]) ||
		(!strings.HasPrefix(got.Paths[0], working) && !strings.HasPrefix(got.Paths[0], resolved)) {
		t.Errorf("paths %v", got.Paths)
	}
	want := "Proposed delivery/upload-retries for the team: Retry in the request.\n" +
		"It waits in the inbox. A person chooses Remember or Dismiss before it goes into a pull request in acme/handbook. Later runs get the memory when a person merges it.\n"
	if out.String() != want {
		t.Errorf("output %q", out.String())
	}
}

func TestRememberSendsNoKindAndNoScopeWhenNoneIsGiven(t *testing.T) {
	server, err := serveHandover([]string{"spec"}, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	var sent map[string]any
	server.Memories(nil, func(received protocol.RememberRequest) (json.RawMessage, error) {
		raw, _ := json.Marshal(received)
		_ = json.Unmarshal(raw, &sent)
		return json.Marshal(protocol.ProposedMemory{Body: received.Body, Scope: "line", Draft: protocol.MemoryDraft{Key: "delivery/x"}})
	})
	t.Setenv(protocol.AgentAPIURLVar, server.URL())
	t.Setenv(protocol.AgentAPITokenVar, server.Token())

	if err := run([]string{"remember", "--body", "Something."}, strings.NewReader(""), new(bytes.Buffer)); err != nil {
		t.Fatalf("run: %v", err)
	}

	keys := make([]string, 0, len(sent))
	for key := range sent {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	if !slices.Equal(keys, []string{"body", "cwd"}) {
		t.Errorf("sent %v", sent)
	}
}

func TestRememberSaysTheProposalWaitsInTheInboxWhereSpotlightCannotWriteIt(t *testing.T) {
	remembering(t, nil, protocol.MemoryDraft{Key: "delivery/upload-retries"})
	out := new(bytes.Buffer)

	if err := run([]string{"remember", "--body", "Retry in the request."}, strings.NewReader(""), out); err != nil {
		t.Fatalf("run: %v", err)
	}

	want := "Proposed delivery/upload-retries for the line: Retry in the request.\n" +
		"It waits in the inbox. A person chooses Remember or Dismiss. Later runs get the memory when a person adds it to the team's memory set.\n"
	if out.String() != want {
		t.Errorf("output %q", out.String())
	}
}

func TestRememberShowsWhySpotlightRejectedIt(t *testing.T) {
	remembering(t, errors.New("api/src/uploads is outside the repositories this run checked out"), protocol.MemoryDraft{})

	err := run([]string{"remember", "--body", "Something.", "--path", "/elsewhere"}, strings.NewReader(""), new(bytes.Buffer))

	if err == nil || !strings.Contains(err.Error(), "outside the repositories") {
		t.Fatalf("got %v", err)
	}
}

func TestRememberRequiresABodyAndAKnownScope(t *testing.T) {
	seen := remembering(t, nil, protocol.MemoryDraft{})

	for _, args := range [][]string{
		{"remember"},
		{"remember", "--body", "Something.", "stray"},
		{"remember", "--body", "Something.", "--scope", "workspace"},
		{"remember", "--body", "Something.", "--kind", "rationale"},
		{"remember", "--body", "Something.", "--supersedes", "delivery/upload-retries"},
	} {
		if err := run(args, strings.NewReader(""), new(bytes.Buffer)); err == nil ||
			!strings.Contains(err.Error(), "spotlight remember --body") {
			t.Errorf("%v: got %v", args, err)
		}
	}
	if len(seen.remembered) != 0 {
		t.Errorf("remembered %+v", seen.remembered)
	}
}

func TestRememberHelpLeavesTheStateOfTheSandboxToTheNote(t *testing.T) {
	rendered := help.NewRegistry(Commands).Render(rememberHelp)

	for _, want := range []string{
		"such as a tool the sandbox image lacks, a service that is down or a secret that is not set",
		"Write it in your handover note instead",
		"A trap that comes with the code or with how the team works is worth remembering",
	} {
		if !strings.Contains(rendered, want) {
			t.Errorf("remember --help does not say %q:\n%s", want, rendered)
		}
	}
}

func TestMemoryHelpNamesKeysAndNoKinds(t *testing.T) {
	registry := help.NewRegistry(Commands)

	for _, command := range []help.Command{recallHelp, rememberHelp, forgetHelp} {
		rendered := registry.Render(command)
		for _, gone := range []string{"--kind", "--supersedes", "M-12", "handle", "rationale"} {
			if strings.Contains(rendered, gone) {
				t.Errorf("%s --help still says %q:\n%s", command.Path, gone, rendered)
			}
		}
	}
}

func forgetting(t *testing.T, draft protocol.MemoryDraft) *[]protocol.ForgetRequest {
	t.Helper()

	server, err := serveHandover([]string{"spec"}, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	seen := []protocol.ForgetRequest{}
	server.Forgetting(func(received protocol.ForgetRequest) (json.RawMessage, error) {
		seen = append(seen, received)
		return json.Marshal(protocol.ProposedMemory{
			ID: "memory_2", Body: "Uploads retry from a queue.", State: "proposed", Scope: "line",
			Forgets: &protocol.Forgetting{Key: received.Key, Reason: received.Because}, Draft: draft,
		})
	})
	t.Setenv(protocol.AgentAPIURLVar, server.URL())
	t.Setenv(protocol.AgentAPITokenVar, server.Token())

	return &seen
}

func TestForgetSendsTheKeyAndTheReason(t *testing.T) {
	seen := forgetting(t, writableDraft())
	out := new(bytes.Buffer)

	err := run([]string{"forget", "delivery/upload-retries", "--because", "The queue was removed."}, strings.NewReader(""), out)
	if err != nil {
		t.Fatalf("run: %v", err)
	}

	if len(*seen) != 1 || (*seen)[0] != (protocol.ForgetRequest{Key: "delivery/upload-retries", Because: "The queue was removed."}) {
		t.Errorf("forgot %+v", *seen)
	}
	want := "Proposed to forget delivery/upload-retries: Uploads retry from a queue.\n" +
		"It waits in the inbox. A person chooses Forget or Dismiss before it goes into a pull request in acme/handbook that deletes its file. The team keeps the memory until a person merges it.\n"
	if out.String() != want {
		t.Errorf("output %q", out.String())
	}
}

func TestForgetTakesATeamKeyAndAReasonFromStandardInput(t *testing.T) {
	seen := forgetting(t, protocol.MemoryDraft{Key: "upload-retries"})
	out := new(bytes.Buffer)

	err := run([]string{"forget", "--because", "-", "upload-retries"}, strings.NewReader("The queue was removed.\n"), out)
	if err != nil {
		t.Fatalf("run: %v", err)
	}

	if len(*seen) != 1 || (*seen)[0] != (protocol.ForgetRequest{Key: "upload-retries", Because: "The queue was removed."}) {
		t.Errorf("forgot %+v", *seen)
	}
	if !strings.Contains(out.String(), "It waits in the inbox. A person chooses Forget or Dismiss. The team keeps the memory until a person removes it") {
		t.Errorf("output %q", out.String())
	}
}

func TestForgetRequiresAKeyAndAReason(t *testing.T) {
	seen := forgetting(t, protocol.MemoryDraft{})

	for _, args := range [][]string{
		{"forget", "--because", "Gone."},
		{"forget", "M-12", "--because", "Gone."},
		{"forget", "delivery/upload-retries.md", "--because", "Gone."},
		{"forget", "a/b/c/d", "--because", "Gone."},
		{"forget", "delivery/upload-retries"},
		{"forget", "delivery/upload-retries", "delivery/flaky-tests", "--because", "Gone."},
	} {
		if err := run(args, strings.NewReader(""), new(bytes.Buffer)); err == nil ||
			!strings.Contains(err.Error(), "spotlight forget <key>") {
			t.Errorf("%v: got %v", args, err)
		}
	}
	if len(*seen) != 0 {
		t.Errorf("forgot %+v", *seen)
	}
}

func hooked(t *testing.T, answer string) *[]protocol.TouchedRequest {
	t.Helper()

	server, err := serveHandover([]string{"spec"}, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	seen := []protocol.TouchedRequest{}
	server.Touches(func(received protocol.TouchedRequest) string {
		seen = append(seen, received)
		return answer
	})
	t.Setenv(protocol.AgentAPIURLVar, server.URL())
	t.Setenv(protocol.AgentAPITokenVar, server.Token())

	return &seen
}

func TestTheHookShowsTheAgentWhatTheTeamRemembersAboutAPathItUsed(t *testing.T) {
	seen := hooked(t, "The team remembers this about `api/src/uploads.ts`, which you just used:")
	out := new(bytes.Buffer)

	err := run([]string{"hook", "post-tool-use"}, strings.NewReader(
		`{"cwd":"/work","tool_name":"Read","tool_input":{"file_path":"/work/api/src/uploads.ts"}}`,
	), out)
	if err != nil {
		t.Fatalf("run: %v", err)
	}

	if len(*seen) != 1 || !slices.Equal((*seen)[0].Paths, []string{"/work/api/src/uploads.ts"}) {
		t.Errorf("touched %+v", *seen)
	}
	var answered struct {
		HookSpecificOutput struct {
			HookEventName     string `json:"hookEventName"`
			AdditionalContext string `json:"additionalContext"`
		} `json:"hookSpecificOutput"`
	}
	if err := json.Unmarshal(out.Bytes(), &answered); err != nil ||
		answered.HookSpecificOutput.HookEventName != "PostToolUse" ||
		!strings.Contains(answered.HookSpecificOutput.AdditionalContext, "api/src/uploads.ts") {
		t.Errorf("output %q", out.String())
	}
}

func TestTheHookSaysNothingWhereThereIsNothingToShow(t *testing.T) {
	hooked(t, "")
	out := new(bytes.Buffer)

	for _, input := range []string{
		`{"cwd":"/work","tool_name":"Read","tool_input":{"file_path":"/work/api/src/uploads.ts"}}`,
		`{"tool_name":"Bash","tool_input":{"command":"ls"}}`,
		`not json`,
	} {
		if err := run([]string{"hook", "post-tool-use"}, strings.NewReader(input), out); err != nil {
			t.Errorf("%s: got %v", input, err)
		}
	}

	if out.Len() != 0 {
		t.Errorf("output %q", out.String())
	}
}

func TestRememberPassesOnTheAnswerItRestsOnAndTheMemoriesItNames(t *testing.T) {
	seen := remembering(t, nil, writableDraft())
	out := new(bytes.Buffer)

	if err := run([]string{
		"remember", "--answer", "task_1:4", "--body", "Uploads retry twice.",
		"--replaces", "delivery/upload-retries", "--beside", "queues", "--beside", "delivery/limits",
	}, strings.NewReader(""), out); err != nil {
		t.Fatalf("run: %v", err)
	}

	if len(seen.remembered) != 1 {
		t.Fatalf("received %+v", seen.remembered)
	}
	got := seen.remembered[0]
	if got.Answer != "task_1:4" || got.Replaces != "delivery/upload-retries" || !slices.Equal(got.Beside, []string{"queues", "delivery/limits"}) {
		t.Errorf("received %+v", got)
	}
	if !strings.Contains(out.String(), "Proposed to forget delivery/upload-retries") {
		t.Errorf("output %q", out.String())
	}
}

func TestRememberNamesOtherMemoriesOnlyWithAnAnswerAndByTheirKeys(t *testing.T) {
	seen := remembering(t, nil, writableDraft())

	for _, args := range [][]string{
		{"remember", "--body", "x", "--replaces", "queues"},
		{"remember", "--body", "x", "--beside", "queues"},
		{"remember", "--answer", "task_1:4", "--body", "x", "--beside", "Not A Key"},
	} {
		if err := run(args, strings.NewReader(""), new(bytes.Buffer)); err == nil {
			t.Errorf("%v was accepted", args)
		}
	}
	if len(seen.remembered) != 0 {
		t.Errorf("received %+v", seen.remembered)
	}
}

func TestForgetPassesOnTheAnswerItRestsOn(t *testing.T) {
	seen := forgetting(t, writableDraft())

	err := run([]string{"forget", "delivery/upload-retries", "--because", "The queue was removed.", "--answer", "task_1:4"}, strings.NewReader(""), new(bytes.Buffer))
	if err != nil {
		t.Fatalf("run: %v", err)
	}

	if len(*seen) != 1 || (*seen)[0].Answer != "task_1:4" {
		t.Errorf("received %+v", *seen)
	}
}

func TestRememberSaysThatAMemoryIsForgottenOnlyWhenTheServerDoes(t *testing.T) {
	rememberingFrom(t, nil, writableDraft(), false)
	out := new(bytes.Buffer)

	if err := run([]string{
		"remember", "--answer", "task_1:4", "--body", "x", "--replaces", "queues",
	}, strings.NewReader(""), out); err != nil {
		t.Fatalf("run: %v", err)
	}

	if strings.Contains(out.String(), "Proposed to forget") {
		t.Errorf("output %q", out.String())
	}
}
