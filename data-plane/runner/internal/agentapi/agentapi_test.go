package agentapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/agentapi"
)

func serve(t *testing.T) *agentapi.Server {
	t.Helper()

	server, err := agentapi.Serve([]string{"spec", "code-review", "review"}, 0, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	return server
}

func post(t *testing.T, server *agentapi.Server, token, body string) (int, string) {
	t.Helper()

	request, err := http.NewRequest(http.MethodPost, server.URL(), strings.NewReader(body))
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	request.Header.Set("Authorization", "Bearer "+token)

	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("post: %v", err)
	}
	defer response.Body.Close()

	read := new(bytes.Buffer)
	_, _ = read.ReadFrom(response.Body)

	return response.StatusCode, read.String()
}

func TestNothingHandedOverIsNoHandover(t *testing.T) {
	if handover := serve(t).TakeHandover(); handover != nil {
		t.Fatalf("expected silence, got %+v", handover)
	}
}

func TestRecordsTheAgentsHandover(t *testing.T) {
	server := serve(t)

	status, body := post(t, server, server.Token(), `{"next":"spec","note":"needs a spec"}`)
	if status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}

	handover := server.TakeHandover()
	if handover == nil || handover.Next != "spec" || handover.Note != "needs a spec" {
		t.Fatalf("got %+v", handover)
	}
}

func handingOverFiles(t *testing.T, files ...protocol.HandedFile) string {
	t.Helper()

	encoded, err := json.Marshal(protocol.Handover{Next: "review", Note: "Look.", Files: files})
	if err != nil {
		t.Fatalf("encode: %v", err)
	}

	return string(encoded)
}

func TestAttachesTheHandedFilesAndKeepsOnlyTheirIDs(t *testing.T) {
	server := serve(t)
	var uploaded []protocol.HandedFile
	server.Attachments(func(_ context.Context, file protocol.HandedFile) (string, error) {
		uploaded = append(uploaded, file)
		return "file_" + file.Name, nil
	})

	status, body := post(t, server, server.Token(), handingOverFiles(t,
		protocol.HandedFile{Name: "light.png", ContentType: "image/png", Data: []byte{1, 2}},
		protocol.HandedFile{Name: "dark.png", ContentType: "image/png", Data: []byte{3}},
	))
	if status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}

	handover := server.TakeHandover()
	if strings.Join(handover.Attachments, ",") != "file_light.png,file_dark.png" || handover.Files != nil {
		t.Fatalf("got %+v", handover)
	}
	if len(uploaded) != 2 || !bytes.Equal(uploaded[0].Data, []byte{1, 2}) || uploaded[1].ContentType != "image/png" {
		t.Fatalf("uploaded %+v", uploaded)
	}
}

func TestSaysWhichFileCouldNotBeAttached(t *testing.T) {
	server := serve(t)
	server.Attachments(func(context.Context, protocol.HandedFile) (string, error) {
		return "", errors.New("storage answered 403 Forbidden")
	})

	status, body := post(t, server, server.Token(), handingOverFiles(t, protocol.HandedFile{Name: "light.png", Data: []byte{1}}))
	if status != http.StatusBadGateway || !strings.Contains(body, "attach light.png: storage answered 403 Forbidden") {
		t.Fatalf("status %d: %s", status, body)
	}
	if handover := server.TakeHandover(); handover != nil {
		t.Fatalf("expected no handover, got %+v", handover)
	}
}

func TestRejectsMoreFilesThanTheLimit(t *testing.T) {
	server := serve(t)
	attached := 0
	server.Attachments(func(context.Context, protocol.HandedFile) (string, error) {
		attached++
		return "file", nil
	})

	files := make([]protocol.HandedFile, protocol.MaxHandoverFiles+1)
	for i := range files {
		files[i] = protocol.HandedFile{Name: "shot.png", Data: []byte{1}}
	}

	status, body := post(t, server, server.Token(), handingOverFiles(t, files...))
	if status != http.StatusUnprocessableEntity || !strings.Contains(body, "the limit is 10") || attached != 0 {
		t.Fatalf("status %d, attached %d: %s", status, attached, body)
	}
}

func TestKeepsNoIDsTheAgentNamedItself(t *testing.T) {
	server := serve(t)

	status, body := post(t, server, server.Token(), `{"next":"review","attachments":["file_of_someone_else"]}`)
	if status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}
	if handover := server.TakeHandover(); handover.Attachments != nil {
		t.Fatalf("got %+v", handover)
	}
}

func TestCarriesASuggestionToCloseTheTask(t *testing.T) {
	server := serve(t)

	status, body := post(t, server, server.Token(), `{"next":"review","suggest":"Done"}`)
	if status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}
	if handover := server.TakeHandover(); handover.Next != "review" || handover.Suggest != "done" {
		t.Fatalf("got %+v", handover)
	}
}

func TestCarriesASuggestionThatTheCauseIsElsewhere(t *testing.T) {
	server := serve(t)

	status, body := post(t, server, server.Token(), `{"next":"review","suggest":" Elsewhere "}`)
	if status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}
	if handover := server.TakeHandover(); handover.Next != "review" || handover.Suggest != "elsewhere" {
		t.Fatalf("got %+v", handover)
	}
}

func TestRejectsASuggestionOtherThanClosingOrElsewhere(t *testing.T) {
	server := serve(t)

	status, body := post(t, server, server.Token(), `{"next":"review","suggest":"code-review"}`)
	if status != http.StatusUnprocessableEntity || !strings.Contains(body, `--suggest takes only "done" or "elsewhere", together with --next "review"`) {
		t.Fatalf("status %d: %s", status, body)
	}
	if handover := server.TakeHandover(); handover != nil {
		t.Fatalf("got %+v", handover)
	}
}

func TestRejectsASuggestionWithoutAPerson(t *testing.T) {
	server := serve(t)

	for _, handover := range []string{
		`{"next":"code-review","suggest":"done"}`,
		`{"next":"code-review","suggest":"elsewhere"}`,
	} {
		status, body := post(t, server, server.Token(), handover)
		if status != http.StatusUnprocessableEntity || !strings.Contains(body, `together with --next "review"`) {
			t.Fatalf("%s: status %d: %s", handover, status, body)
		}
	}
}

func TestRejectsAHandoverLargerThanItsFilesMayBe(t *testing.T) {
	server := serve(t)
	attached := 0
	server.Attachments(func(context.Context, protocol.HandedFile) (string, error) {
		attached++
		return "file", nil
	})

	oversized := `{"next":"review","note":"` + strings.Repeat("x", protocol.MaxHandoverBodyBytes) + `"}`

	status, body := post(t, server, server.Token(), oversized)
	if status != http.StatusRequestEntityTooLarge || !strings.Contains(body, "too large") || attached != 0 {
		t.Fatalf("status %d, attached %d: %s", status, attached, body)
	}
}

func TestRejectsAFileLargerThanTheLimit(t *testing.T) {
	server := serve(t)

	status, body := post(t, server, server.Token(), handingOverFiles(t,
		protocol.HandedFile{Name: "big.png", Data: make([]byte, protocol.MaxHandoverFileBytes+1)},
	))
	if status != http.StatusUnprocessableEntity || !strings.Contains(body, "big.png is larger than 25 MB") {
		t.Fatalf("status %d: %s", status, body[:min(len(body), 200)])
	}
}

func TestDropsTheFilesWhereTheRunCannotAttach(t *testing.T) {
	server := serve(t)

	status, body := post(t, server, server.Token(), handingOverFiles(t, protocol.HandedFile{Name: "light.png", Data: []byte{1}}))
	if status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}
	if handover := server.TakeHandover(); handover.Next != "review" || handover.Attachments != nil {
		t.Fatalf("got %+v", handover)
	}
}

func TestAnswersInTheSpellingTheControlPlaneSent(t *testing.T) {
	server := serve(t)

	if status, body := post(t, server, server.Token(), `{"next":"CODE-REVIEW"}`); status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}

	if handover := server.TakeHandover(); handover.Next != "code-review" {
		t.Fatalf("got %q", handover.Next)
	}
}

func TestRejectsAWordThatIsNotOnOffer(t *testing.T) {
	server := serve(t)

	status, body := post(t, server, server.Token(), `{"next":"Deployment"}`)
	if status != http.StatusUnprocessableEntity {
		t.Fatalf("status %d", status)
	}

	for _, wanted := range []string{"Deployment", "spec", "code-review", "review"} {
		if !strings.Contains(body, wanted) {
			t.Fatalf("error %q never mentions %q", body, wanted)
		}
	}

	if handover := server.TakeHandover(); handover != nil {
		t.Fatalf("rejected but recorded %+v", handover)
	}
}

func TestLastWordWins(t *testing.T) {
	server := serve(t)

	post(t, server, server.Token(), `{"next":"spec","note":"first"}`)
	post(t, server, server.Token(), `{"next":"review","note":"second"}`)

	if handover := server.TakeHandover(); handover.Next != "review" || handover.Note != "second" {
		t.Fatalf("got %+v", handover)
	}
}

func TestAHandoverIsTakenOncePerTurn(t *testing.T) {
	server := serve(t)

	post(t, server, server.Token(), `{"next":"review","note":"is this right?"}`)

	if handover := server.TakeHandover(); handover == nil || handover.Next != "review" {
		t.Fatalf("got %+v", handover)
	}
	if again := server.TakeHandover(); again != nil {
		t.Fatalf("the next turn would take %+v again", again)
	}

	post(t, server, server.Token(), `{"next":"spec"}`)
	if handover := server.TakeHandover(); handover == nil || handover.Next != "spec" {
		t.Fatalf("the next turn's handover was %+v", handover)
	}
}

func TestAnotherRunsTokenHandsOverNothing(t *testing.T) {
	server := serve(t)
	other := serve(t)

	if status, _ := post(t, server, other.Token(), `{"next":"spec"}`); status != http.StatusUnauthorized {
		t.Fatalf("status %d", status)
	}

	if handover := server.TakeHandover(); handover != nil {
		t.Fatalf("recorded %+v", handover)
	}
}

func TestUnreadableBodyIsRejected(t *testing.T) {
	server := serve(t)

	if status, _ := post(t, server, server.Token(), `{`); status != http.StatusBadRequest {
		t.Fatalf("status %d", status)
	}
}

func TestARunWithNowhereToHandOverTakesNoHandover(t *testing.T) {
	server, err := agentapi.Serve(nil, 0, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	status, body := post(t, server, server.Token(), `{"next":"review","note":"Done."}`)

	if status != http.StatusUnprocessableEntity || !strings.Contains(body, "takes no handover") {
		t.Fatalf("status %d: %s", status, body)
	}
	if handover := server.TakeHandover(); handover != nil {
		t.Fatalf("expected no handover, got %+v", handover)
	}
}

func serveLimited(t *testing.T, limit int) *agentapi.Server {
	t.Helper()

	server, err := agentapi.Serve([]string{"spec"}, limit, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	return server
}

func TestRejectsANoteLongerThanTheControlPlaneWillTake(t *testing.T) {
	server := serveLimited(t, 20)

	status, body := post(t, server, server.Token(),
		`{"next":"spec","note":"`+strings.Repeat("x", 40)+`"}`)

	if status != http.StatusUnprocessableEntity {
		t.Fatalf("status = %d, want 422", status)
	}
	for _, want := range []string{"40 characters", "limit is 20", "say it shorter"} {
		if !strings.Contains(body, want) {
			t.Errorf("got %q, want it to mention %q", body, want)
		}
	}
}

func TestTakesANoteInsideTheLimit(t *testing.T) {
	server := serveLimited(t, 20)

	status, _ := post(t, server, server.Token(),
		`{"next":"spec","note":"short enough"}`)

	if status != http.StatusNoContent {
		t.Fatalf("status = %d, want 204", status)
	}
}

func TestRejectsNothingForLengthWhenNoLimitIsSet(t *testing.T) {
	server := serveLimited(t, 0)

	status, _ := post(t, server, server.Token(),
		`{"next":"spec","note":"`+strings.Repeat("x", 9000)+`"}`)

	if status != http.StatusNoContent {
		t.Fatalf("status = %d, want 204", status)
	}
}

func TestCarriesAToolCallToSpotlight(t *testing.T) {
	server := serve(t)

	var called, carried string
	server.Tools([]string{"pull-request"}, func(_ context.Context, name string, input json.RawMessage) (json.RawMessage, error) {
		called, carried = name, string(input)
		return json.RawMessage(`{"output":"https://github.com/acme/widgets/pull/7"}`), nil
	})

	status, body := postTo(t, server, protocol.AgentAPIToolsPath+"pull-request", server.Token(),
		`{"title":"Fix the queue","body":"what it does"}`)

	if status != http.StatusOK {
		t.Fatalf("status = %d, want 200: %s", status, body)
	}
	if called != "pull-request" || carried != `{"title":"Fix the queue","body":"what it does"}` {
		t.Errorf("called %q with %s, want the input carried whole", called, carried)
	}
	if body != `{"output":"https://github.com/acme/widgets/pull/7"}` {
		t.Errorf("got %q, want the answer carried whole", body)
	}
}

func TestDeniesAToolNotEnabledForTheRun(t *testing.T) {
	server := serve(t)
	server.Tools([]string{"pull-request"}, func(context.Context, string, json.RawMessage) (json.RawMessage, error) {
		t.Error("carried it to Spotlight anyway")
		return nil, nil
	})

	status, body := postTo(t, server, protocol.AgentAPIToolsPath+"deploy", server.Token(), `{}`)

	if status != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", status)
	}
	if !strings.Contains(body, "pull-request") {
		t.Errorf("got %q, want what is enabled for it", body)
	}
}

func TestDeniesEveryToolWhereNoneAreEnabled(t *testing.T) {
	server := serve(t)

	status, body := postTo(t, server, protocol.AgentAPIToolsPath+"pull-request", server.Token(), `{"title":"x"}`)

	if status != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", status)
	}
	if !strings.Contains(body, "it has: nothing") {
		t.Errorf("got %q, want that it has nothing enabled", body)
	}
}

func TestRejectsToolInputThatIsNotJSON(t *testing.T) {
	server := serve(t)
	server.Tools([]string{"pull-request"}, func(context.Context, string, json.RawMessage) (json.RawMessage, error) {
		t.Error("carried it to Spotlight anyway")
		return nil, nil
	})

	status, _ := postTo(t, server, protocol.AgentAPIToolsPath+"pull-request", server.Token(), `title=x`)

	if status != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", status)
	}
}

func TestSaysWhatSpotlightRejectedOfATool(t *testing.T) {
	server := serve(t)
	server.Tools([]string{"pull-request"}, func(context.Context, string, json.RawMessage) (json.RawMessage, error) {
		return nil, errors.New("pull-request needs a title: say what to call it")
	})

	status, body := postTo(t, server, protocol.AgentAPIToolsPath+"pull-request", server.Token(), `{}`)

	if status != http.StatusBadGateway || !strings.Contains(body, "say what to call it") {
		t.Fatalf("status = %d, got %q, want Spotlight's reason", status, body)
	}
}

func postTo(t *testing.T, server *agentapi.Server, path, token, body string) (int, string) {
	t.Helper()

	request, err := http.NewRequest(
		http.MethodPost,
		strings.TrimSuffix(server.URL(), "/")+path,
		strings.NewReader(body),
	)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	request.Header.Set("Authorization", "Bearer "+token)

	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("post: %v", err)
	}
	defer response.Body.Close()

	read := new(bytes.Buffer)
	_, _ = read.ReadFrom(response.Body)

	return response.StatusCode, strings.TrimSpace(read.String())
}

func TestRepliesToAReviewCommentThroughSpotlight(t *testing.T) {
	var replied protocol.ReviewCommentReply
	server, err := agentapi.Serve([]string{"spec"}, 0,
		func(_ context.Context, reply protocol.ReviewCommentReply) (protocol.ReviewCommentReplied, error) {
			replied = reply
			return protocol.ReviewCommentReplied{}, nil
		})
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	status, body := postTo(t, server, protocol.AgentAPIReviewCommentReplyPath, server.Token(),
		`{"handle":"c3","body":"Split out in 4a1c2b0.","resolve":true}`)

	if status != http.StatusOK {
		t.Fatalf("status = %d, want 200: %s", status, body)
	}
	if replied.Handle != "c3" || !replied.Resolve {
		t.Errorf("replied = %+v, want the review comment the agent named", replied)
	}
}

func TestSaysWhyAReplyLeftItsCommentUnresolved(t *testing.T) {
	server, err := agentapi.Serve([]string{"spec"}, 0,
		func(context.Context, protocol.ReviewCommentReply) (protocol.ReviewCommentReplied, error) {
			return protocol.ReviewCommentReplied{Unresolved: "it has no thread"}, nil
		})
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	status, body := postTo(t, server, protocol.AgentAPIReviewCommentReplyPath, server.Token(),
		`{"handle":"c3","body":"Done.","resolve":true}`)

	if status != http.StatusOK || body != `{"unresolved":"it has no thread"}` {
		t.Errorf("status = %d: %s", status, body)
	}
}

func TestRejectsAReplyWithNothingToGoOn(t *testing.T) {
	server, err := agentapi.Serve([]string{"spec"}, 0,
		func(context.Context, protocol.ReviewCommentReply) (protocol.ReviewCommentReplied, error) {
			t.Error("replied anyway")
			return protocol.ReviewCommentReplied{}, nil
		})
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	for _, body := range []string{`{"body":"x"}`, `{"handle":"c1"}`} {
		status, _ := postTo(t, server, protocol.AgentAPIReviewCommentReplyPath, server.Token(), body)
		if status != http.StatusUnprocessableEntity {
			t.Errorf("status = %d for %s, want 422", status, body)
		}
	}
}

func TestSaysWhenTheRunCannotReplyToAReviewComment(t *testing.T) {
	server, err := agentapi.Serve([]string{"spec"}, 0, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	status, _ := postTo(t, server, protocol.AgentAPIReviewCommentReplyPath, server.Token(),
		`{"handle":"c1","body":"x"}`)

	if status != http.StatusNotImplemented {
		t.Fatalf("status = %d, want 501", status)
	}
}

func TestDescribesOnlyTheToolsEnabledForTheRun(t *testing.T) {
	server := serve(t)
	server.Tools([]string{"linear.comment"}, func(context.Context, string, json.RawMessage) (json.RawMessage, error) {
		return nil, nil
	})
	server.Manifest([]protocol.ToolManifest{
		{Name: "linear.comment", Description: "Comment on the issue.", Inputs: []protocol.ToolInputManifest{
			{Name: "body", Schema: json.RawMessage(`{"type":["string","null"]}`), Required: true},
		}},
		{Name: "linear.close", Description: "Close the issue."},
	})

	request, err := http.NewRequest(http.MethodGet, strings.TrimSuffix(server.URL(), "/")+"/tools", nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Authorization", "Bearer "+server.Token())

	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()

	var described []protocol.ToolManifest
	if err := json.NewDecoder(response.Body).Decode(&described); err != nil {
		t.Fatalf("decode: %v", err)
	}

	if response.StatusCode != http.StatusOK || len(described) != 1 || described[0].Name != "linear.comment" {
		t.Fatalf("status %d, described %+v", response.StatusCode, described)
	}
	if schema := string(described[0].Inputs[0].Schema); schema != `{"type":["string","null"]}` {
		t.Errorf("described the body as %s, want its schema as written", schema)
	}
}

func TestRejectsAToolRequestNamingNoTool(t *testing.T) {
	server := serve(t)
	server.Tools([]string{"pull-request"}, func(context.Context, string, json.RawMessage) (json.RawMessage, error) {
		t.Error("carried it to Spotlight anyway")
		return nil, nil
	})

	status, body := postTo(t, server, protocol.AgentAPIToolsPath, server.Token(), `{"next":"spec"}`)

	if status != http.StatusNotFound || !strings.Contains(body, "name the tool") {
		t.Fatalf("status = %d, got %q, want it to require a tool name", status, body)
	}
	if handover := server.TakeHandover(); handover != nil {
		t.Fatalf("recorded a handover %+v", handover)
	}
}

func owingAPullRequest(t *testing.T, opens func() error) *agentapi.Server {
	t.Helper()

	server, err := agentapi.Serve([]string{"done", "review"}, 0, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	server.Tools([]string{"pull-request"}, func(context.Context, string, json.RawMessage) (json.RawMessage, error) {
		if err := opens(); err != nil {
			return nil, err
		}
		return json.RawMessage(`{"url":"https://github.com/acme/widgets/pull/7"}`), nil
	})
	server.OwePullRequest()

	return server
}

func TestRefusesDoneUntilTheRunCallsThePullRequestToolWithoutOfferingReview(t *testing.T) {
	server := owingAPullRequest(t, func() error { return nil })

	status, body := post(t, server, server.Token(), `{"next":"done","note":"Sound."}`)
	// Maintenance reads "the task has no pull request" as a run that missed the pull-request tool.
	if status != http.StatusUnprocessableEntity || !strings.HasPrefix(body, "the task has no pull request") ||
		!strings.Contains(body, "spotlight tools call pull-request") {
		t.Fatalf("status %d: %s", status, body)
	}
	if strings.Contains(body, "review") {
		t.Errorf("the refusal offers review: %s", body)
	}
	if handover := server.TakeHandover(); handover != nil {
		t.Fatalf("expected no handover, got %+v", handover)
	}

	if status, body := postTo(t, server, protocol.AgentAPIToolsPath+"pull-request", server.Token(), `{"title":"x"}`); status != http.StatusOK {
		t.Fatalf("tool status %d: %s", status, body)
	}

	if status, body := post(t, server, server.Token(), `{"next":"done","note":"Sound."}`); status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}
}

func TestStillRefusesDoneWhenThePullRequestToolFailed(t *testing.T) {
	server := owingAPullRequest(t, func() error { return errors.New("a hook stopped the pull request") })

	postTo(t, server, protocol.AgentAPIToolsPath+"pull-request", server.Token(), `{"title":"x"}`)

	if status, body := post(t, server, server.Token(), `{"next":"done"}`); status != http.StatusUnprocessableEntity {
		t.Fatalf("status %d: %s", status, body)
	}
}

// The r11-a shape: Code Review approves, cannot open the pull request with gh, and asks a person to open it.
func TestPointsARunThatOwesAPullRequestToTheToolBeforeItAsksAPerson(t *testing.T) {
	server := owingAPullRequest(t, func() error { return nil })
	asked := `{"next":"review","suggest":"done","note":"Verdict: APPROVED. Ready for PR creation and merge."}`

	status, body := post(t, server, server.Token(), asked)
	// Maintenance reads "the task has no pull request" as a run that missed the pull-request tool.
	if status != http.StatusUnprocessableEntity || !strings.HasPrefix(body, "the task has no pull request") ||
		!strings.Contains(body, "spotlight tools call pull-request") {
		t.Fatalf("status %d: %s", status, body)
	}
	if handover := server.TakeHandover(); handover != nil {
		t.Fatalf("expected no handover, got %+v", handover)
	}

	if status, body := post(t, server, server.Token(), asked); status != http.StatusNoContent {
		t.Fatalf("asked again: status %d: %s", status, body)
	}
}

func TestTakesReviewAtOnceFromARunToldOfThePullRequestByItsDoneRefusal(t *testing.T) {
	server := owingAPullRequest(t, func() error { return nil })

	if status, _ := post(t, server, server.Token(), `{"next":"done"}`); status != http.StatusUnprocessableEntity {
		t.Fatalf("done status %d", status)
	}

	if status, body := post(t, server, server.Token(), `{"next":"review","suggest":"done","note":"Nothing to change."}`); status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}
}

func TestTakesReviewAtOnceFromARunThatOpenedItsPullRequest(t *testing.T) {
	server := owingAPullRequest(t, func() error { return nil })

	if status, body := postTo(t, server, protocol.AgentAPIToolsPath+"pull-request", server.Token(), `{"title":"x"}`); status != http.StatusOK {
		t.Fatalf("tool status %d: %s", status, body)
	}

	if status, body := post(t, server, server.Token(), `{"next":"review","note":"Should the flag default on?"}`); status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}
}

func TestTakesReviewAtOnceFromARunThatOwesNoPullRequest(t *testing.T) {
	server, err := agentapi.Serve([]string{"done", "review"}, 0, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	if status, body := post(t, server, server.Token(), `{"next":"review","note":"Which one?"}`); status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}
}

func TestTakesDoneFromARunThatOwesNoPullRequest(t *testing.T) {
	server, err := agentapi.Serve([]string{"done"}, 0, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	if status, body := post(t, server, server.Token(), `{"next":"done"}`); status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}
}

func TestRefusesOnceTheAskAPersonJustAnswered(t *testing.T) {
	server, err := agentapi.Serve([]string{"done", "review"}, 0, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	server.Answered(protocol.Ask{Next: "review", Suggest: "done", Note: "Ready  to close."})
	asked := `{"next":"review","suggest":"done","note":"ready to close."}`

	if status, body := post(t, server, server.Token(), asked); status != http.StatusUnprocessableEntity ||
		!strings.HasPrefix(body, "a person already answered this ask") {
		t.Fatalf("status %d: %s", status, body)
	}
	if status, body := post(t, server, server.Token(), asked); status != http.StatusNoContent {
		t.Fatalf("asked again: status %d: %s", status, body)
	}
}

func TestTakesANewQuestionAfterAnAnsweredAskAtOnce(t *testing.T) {
	server, err := agentapi.Serve([]string{"done", "review"}, 0, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	server.Answered(protocol.Ask{Next: "review", Suggest: "done"})

	if status, body := post(t, server, server.Token(), `{"next":"review","note":"Which queue?"}`); status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}
}

func TestTakesADifferentQuestionWithTheSameSuggestionAfterAnAnsweredAsk(t *testing.T) {
	server, err := agentapi.Serve([]string{"done", "review"}, 0, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	server.Answered(protocol.Ask{Next: "review", Note: "Which queue?"})

	if status, body := post(t, server, server.Token(), `{"next":"review","note":"Is the migration safe?"}`); status != http.StatusNoContent {
		t.Fatalf("status %d: %s", status, body)
	}
}
