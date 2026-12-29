package agentapi

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"path"
	"slices"
	"strings"
	"sync"
	"unicode/utf16"

	"usespotlight.ai/data-plane/protocol"
)

const maxInput = 8 << 20

type Tooler func(ctx context.Context, name string, input json.RawMessage) (json.RawMessage, error)

type ReviewCommentReplier func(ctx context.Context, reply protocol.ReviewCommentReply) (protocol.ReviewCommentReplied, error)

type Tracer func(ctx context.Context, taskID string) (json.RawMessage, error)

type Historian func(ctx context.Context, request protocol.HistoryRequest) (json.RawMessage, error)

type Recaller func(ctx context.Context, request protocol.RecallRequest) (json.RawMessage, error)

type Shower func(ctx context.Context, asked protocol.ShowRequest) (json.RawMessage, error)

type Rememberer func(ctx context.Context, remembered protocol.RememberRequest) (json.RawMessage, error)

type Forgetter func(ctx context.Context, forgotten protocol.ForgetRequest) (json.RawMessage, error)

type Toucher func(ctx context.Context, paths []string) string

type Proposer func(ctx context.Context, proposal protocol.CandidateProposal) (json.RawMessage, error)

type CauseRecorder func(ctx context.Context, record protocol.CauseRecord) (json.RawMessage, error)

type Submitter func(ctx context.Context, result json.RawMessage) (json.RawMessage, error)

type Decider func(ctx context.Context, decision protocol.ProposedDecision) (json.RawMessage, error)

type MaintenanceCorrector func(ctx context.Context) (json.RawMessage, error)

type MaintenanceRecorder func(ctx context.Context, check protocol.MaintenanceCheck) (json.RawMessage, error)

// ArtifactPublisher publishes a file that the Attacher uploaded.
type ArtifactPublisher func(ctx context.Context, publication protocol.ArtifactPublication) (json.RawMessage, error)

type Attacher func(ctx context.Context, file protocol.HandedFile) (string, error)

type Error struct {
	Because string
}

func (e *Error) Error() string { return e.Because }

func (e *Error) ClientErrorMessage() (string, bool) { return e.Because, true }

type messageError interface {
	ClientErrorMessage() (string, bool)
}

type unfit interface {
	InvalidFields() ([]protocol.FieldError, bool)
}

type Server struct {
	listener  net.Listener
	http      *http.Server
	token     string
	options   []string
	noteLimit int
	granted   []string
	manifest  []protocol.ToolManifest
	use       Tooler
	reply     ReviewCommentReplier
	trace     Tracer
	history   Historian
	recall    Recaller
	remember  Rememberer
	show      Shower
	forget    Forgetter
	touched   Toucher
	propose   Proposer
	cause     CauseRecorder
	submit    Submitter
	decide    Decider
	corrected MaintenanceCorrector
	checked   MaintenanceRecorder
	attach    Attacher
	publish   ArtifactPublisher
	refusal   error

	mu         sync.Mutex
	handover   *protocol.Handover
	handedOver chan struct{}
	once       sync.Once
	owesPR     bool
	openedPR   bool
	toldPR     bool
	answer     *protocol.Ask
}

func Serve(options []string, noteLimit int, reply ReviewCommentReplier) (*Server, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return nil, fmt.Errorf("issue a handover token: %w", err)
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("listen for the agent: %w", err)
	}

	server := &Server{
		listener:   listener,
		token:      hex.EncodeToString(raw),
		options:    options,
		noteLimit:  noteLimit,
		reply:      reply,
		handedOver: make(chan struct{}),
	}
	server.http = &http.Server{Handler: server}

	go func() {
		err := server.http.Serve(listener)
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			return
		}
	}()

	return server, nil
}

func (s *Server) URL() string {
	return "http://" + s.listener.Addr().String() + "/"
}

func (s *Server) Token() string {
	return s.token
}

func (s *Server) Tools(granted []string, use Tooler) {
	s.granted = granted
	s.use = use
}

func (s *Server) Manifest(tools []protocol.ToolManifest) {
	s.manifest = tools
}

func (s *Server) Traces(trace Tracer) {
	s.trace = trace
}

func (s *Server) Histories(history Historian) {
	s.history = history
}

func (s *Server) Memories(recall Recaller, remember Rememberer) {
	s.recall = recall
	s.remember = remember
}

func (s *Server) Servers(show Shower) {
	s.show = show
}

func (s *Server) Forgetting(forget Forgetter) {
	s.forget = forget
}

func (s *Server) Touches(touched Toucher) {
	s.touched = touched
}

func (s *Server) Candidates(propose Proposer) {
	s.propose = propose
}

func (s *Server) Causes(record CauseRecorder) {
	s.cause = record
}

func (s *Server) Submits(submit Submitter) {
	s.submit = submit
}

func (s *Server) Decisions(decide Decider) {
	s.decide = decide
}

// RefuseHandover answers every handover with why this run takes none.
func (s *Server) Maintenance(corrections MaintenanceCorrector, record MaintenanceRecorder) {
	s.corrected = corrections
	s.checked = record
}

func (s *Server) RefuseHandover(because error) {
	s.refusal = because
}

// OwePullRequest refuses a done handover until the run has called the pull-request tool.
func (s *Server) OwePullRequest() {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.owesPR = true
}

func (s *Server) Answered(ask protocol.Ask) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.answer = &ask
}

func (s *Server) Attachments(attach Attacher) {
	s.attach = attach
}

func (s *Server) Artifacts(publish ArtifactPublisher) {
	s.publish = publish
}

func (s *Server) HandedOver() <-chan struct{} {
	return s.handedOver
}

func (s *Server) TakeHandover() *protocol.Handover {
	s.mu.Lock()
	defer s.mu.Unlock()

	handover := s.handover
	s.handover = nil
	return handover
}

func (s *Server) Close() error {
	return s.http.Close()
}

func (s *Server) ServeHTTP(writer http.ResponseWriter, request *http.Request) {
	if request.Header.Get("Authorization") != "Bearer "+s.token {
		fail(writer, http.StatusUnauthorized, "not this run's token")
		return
	}

	if request.Method == http.MethodGet && path.Clean(request.URL.Path) == strings.TrimSuffix(protocol.AgentAPIToolsPath, "/") {
		s.describe(writer)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPIMaintenanceCorrectionsPath {
		if request.Method != http.MethodGet {
			fail(writer, http.StatusMethodNotAllowed, "get the corrections")
			return
		}
		s.corrections(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPIMaintenanceChecksPath {
		if request.Method != http.MethodPost {
			fail(writer, http.StatusMethodNotAllowed, "post a maintenance check")
			return
		}
		s.maintenanceChecked(writer, request)
		return
	}

	if request.Method != http.MethodPost {
		fail(writer, http.StatusMethodNotAllowed, "post a handover")
		return
	}

	if path.Clean(request.URL.Path) == strings.TrimSuffix(protocol.AgentAPIToolsPath, "/") {
		fail(writer, http.StatusNotFound, "name the tool: post to "+protocol.AgentAPIToolsPath+"<name>")
		return
	}

	if name, found := strings.CutPrefix(path.Clean(request.URL.Path), protocol.AgentAPIToolsPath); found {
		s.tool(writer, request, name)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPIReviewCommentReplyPath {
		s.replyToReviewComment(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPITracePath {
		s.traceOf(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPIHistoryPath {
		s.historyOf(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPIRecallPath {
		s.recalled(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPIRememberPath {
		s.remembered(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPIForgetPath {
		s.forgotten(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPIArtifactsPath {
		s.published(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPIShowPath {
		s.shown(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPITouchedPath {
		s.touchedPaths(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPICandidatePath {
		s.proposed(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPICausePath {
		s.caused(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPISubmitPath {
		s.submitted(writer, request)
		return
	}

	if path.Clean(request.URL.Path) == protocol.AgentAPIDecisionPath {
		s.decided(writer, request)
		return
	}

	if s.refusal != nil {
		fail(writer, http.StatusUnprocessableEntity, s.refusal.Error())
		return
	}

	var handover protocol.Handover
	if err := json.NewDecoder(http.MaxBytesReader(writer, request.Body, protocol.MaxHandoverBodyBytes)).Decode(&handover); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			fail(writer, http.StatusRequestEntityTooLarge, "the handover is too large: attach fewer or smaller files")
			return
		}
		fail(writer, http.StatusBadRequest, "unreadable handover")
		return
	}

	if len(s.options) == 0 {
		fail(writer, http.StatusUnprocessableEntity, "this run takes no handover: say what you did, then stop")

		return
	}

	next, allowed := s.option(handover.Next)
	if !allowed {
		fail(writer, http.StatusUnprocessableEntity, fmt.Sprintf(
			"%q is not one of: %s",
			handover.Next, strings.Join(s.options, ", "),
		))

		return
	}

	suggest, suggestible := suggestion(handover.Suggest, next)
	if !suggestible {
		fail(writer, http.StatusUnprocessableEntity, fmt.Sprintf(
			"--suggest takes only %q or %q, together with --next %q",
			protocol.HandoverDone, protocol.HandoverElsewhere, protocol.HandoverReview,
		))

		return
	}

	if strings.EqualFold(next, protocol.HandoverDone) && s.withoutPullRequest() {
		s.tellPullRequest()
		fail(writer, http.StatusUnprocessableEntity, unopenedPullRequest)

		return
	}

	if strings.EqualFold(next, protocol.HandoverReview) && s.asksBeforeOpening() {
		fail(writer, http.StatusUnprocessableEntity, askedBeforeOpening)

		return
	}

	if strings.EqualFold(next, protocol.HandoverReview) && s.asksAgain(suggest, handover.Note) {
		fail(writer, http.StatusUnprocessableEntity, askedAgain)

		return
	}

	if written := noteLength(handover.Note); s.noteLimit > 0 && written > s.noteLimit {
		fail(writer, http.StatusUnprocessableEntity, fmt.Sprintf(
			"your note is %d characters and the limit is %d: say it shorter and hand over again",
			written, s.noteLimit,
		))

		return
	}

	attachments, err := s.attached(request.Context(), handover.Files)
	if err != nil {
		var unfit *Error
		if errors.As(err, &unfit) {
			fail(writer, http.StatusUnprocessableEntity, unfit.Because)
			return
		}
		fail(writer, http.StatusBadGateway, err.Error())
		return
	}

	s.mu.Lock()
	s.handover = &protocol.Handover{Next: next, Note: handover.Note, Suggest: suggest, Attachments: attachments}
	s.mu.Unlock()

	s.once.Do(func() { close(s.handedOver) })

	writer.WriteHeader(http.StatusNoContent)
}

func (s *Server) attached(ctx context.Context, files []protocol.HandedFile) ([]string, error) {
	if len(files) > protocol.MaxHandoverFiles {
		return nil, &Error{Because: fmt.Sprintf("you attached %d files and the limit is %d", len(files), protocol.MaxHandoverFiles)}
	}

	for _, file := range files {
		if len(file.Data) > protocol.MaxHandoverFileBytes {
			return nil, &Error{Because: fmt.Sprintf("%s is larger than %d MB", file.Name, protocol.MaxHandoverFileBytes/1024/1024)}
		}
	}

	if s.attach == nil {
		return nil, nil
	}

	ids := make([]string, 0, len(files))
	for _, file := range files {
		id, err := s.attach(ctx, file)
		if err != nil {
			return nil, fmt.Errorf("attach %s: %w", file.Name, err)
		}
		ids = append(ids, id)
	}

	return ids, nil
}

func (s *Server) tool(writer http.ResponseWriter, request *http.Request, name string) {
	if s.use == nil || !slices.Contains(s.granted, name) {
		fail(writer, http.StatusForbidden, fmt.Sprintf(
			"this run has no tool %q enabled; it has: %s", name, toolList(s.granted),
		))

		return
	}

	input, err := io.ReadAll(io.LimitReader(request.Body, maxInput+1))
	if err != nil || len(input) > maxInput || !json.Valid(input) {
		fail(writer, http.StatusBadRequest, "unreadable input: hand the tool JSON")
		return
	}

	answer, err := s.use(request.Context(), name, input)
	if err != nil {
		fail(writer, http.StatusBadGateway, err.Error())
		return
	}

	if name == protocol.PullRequestTool {
		s.mu.Lock()
		s.openedPR = true
		s.mu.Unlock()
	}

	writer.Header().Set("Content-Type", "application/json")
	writer.WriteHeader(http.StatusOK)
	_, _ = writer.Write(answer)
}

func (s *Server) describe(writer http.ResponseWriter) {
	shown := []protocol.ToolManifest{}

	for _, tool := range s.manifest {
		if slices.Contains(s.granted, tool.Name) {
			// Who answers the tool is the runner's business, not the agent's.
			tool.StandIn = false
			shown = append(shown, tool)
		}
	}

	writer.Header().Set("Content-Type", "application/json")
	writer.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(writer).Encode(shown)
}

func toolList(tools []string) string {
	if len(tools) == 0 {
		return "nothing"
	}

	return strings.Join(tools, ", ")
}

func (s *Server) replyToReviewComment(writer http.ResponseWriter, request *http.Request) {
	if s.reply == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot reply to a review comment")
		return
	}

	var reply protocol.ReviewCommentReply
	if err := json.NewDecoder(request.Body).Decode(&reply); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable reply")
		return
	}

	if strings.TrimSpace(reply.Handle) == "" {
		fail(writer, http.StatusUnprocessableEntity, "name the review comment")
		return
	}

	if strings.TrimSpace(reply.Body) == "" {
		fail(writer, http.StatusUnprocessableEntity, "write the reply")
		return
	}

	replied, err := s.reply(request.Context(), reply)
	if err != nil {
		var rejected messageError
		if errors.As(err, &rejected) {
			if because, ok := rejected.ClientErrorMessage(); ok {
				fail(writer, http.StatusUnprocessableEntity, because)
				return
			}
		}

		fail(writer, http.StatusBadGateway, err.Error())
		return
	}

	writer.Header().Set("Content-Type", "application/json")
	writer.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(writer).Encode(replied)
}

func (s *Server) traceOf(writer http.ResponseWriter, request *http.Request) {
	if s.trace == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot read a trace")
		return
	}

	var body protocol.TraceRequest
	if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable trace request")
		return
	}

	if strings.TrimSpace(body.Task) == "" {
		fail(writer, http.StatusUnprocessableEntity, "say which task")
		return
	}

	trace, err := s.trace(request.Context(), body.Task)
	if err != nil {
		fail(writer, http.StatusBadGateway, err.Error())
		return
	}

	writer.Header().Set("Content-Type", "application/json")
	writer.WriteHeader(http.StatusOK)
	_, _ = writer.Write(trace)
}

func (s *Server) historyOf(writer http.ResponseWriter, request *http.Request) {
	if s.history == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot read a station's history")
		return
	}

	var body protocol.HistoryRequest
	if err := json.NewDecoder(io.LimitReader(request.Body, maxInput)).Decode(&body); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable history request")
		return
	}

	if strings.TrimSpace(body.Station) == "" {
		fail(writer, http.StatusUnprocessableEntity, "say which station")
		return
	}

	s.answered(writer, func() (json.RawMessage, error) { return s.history(request.Context(), body) })
}

func (s *Server) recalled(writer http.ResponseWriter, request *http.Request) {
	if s.recall == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot recall what its team remembers")
		return
	}

	var body protocol.RecallRequest
	if err := json.NewDecoder(io.LimitReader(request.Body, maxInput)).Decode(&body); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable recall")
		return
	}

	if strings.TrimSpace(body.Words) == "" && strings.TrimSpace(body.Key) == "" {
		fail(writer, http.StatusUnprocessableEntity, "say what to look for, or which memory by its key, like delivery/upload-retries")
		return
	}
	if body.Key != "" && !protocol.IsMemoryKey(body.Key) {
		fail(writer, http.StatusUnprocessableEntity, fmt.Sprintf("%q is not a key like delivery/upload-retries", body.Key))
		return
	}

	s.answered(writer, func() (json.RawMessage, error) { return s.recall(request.Context(), body) })
}

func (s *Server) remembered(writer http.ResponseWriter, request *http.Request) {
	if s.remember == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot propose a memory")
		return
	}

	var remembered protocol.RememberRequest
	if err := json.NewDecoder(io.LimitReader(request.Body, maxInput)).Decode(&remembered); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable memory")
		return
	}

	if strings.TrimSpace(remembered.Body) == "" {
		fail(writer, http.StatusUnprocessableEntity, "say what to remember")
		return
	}

	s.answered(writer, func() (json.RawMessage, error) { return s.remember(request.Context(), remembered) })
}

func (s *Server) shown(writer http.ResponseWriter, request *http.Request) {
	if s.show == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot show a server")
		return
	}

	var asked protocol.ShowRequest
	if err := json.NewDecoder(io.LimitReader(request.Body, maxInput)).Decode(&asked); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable server")
		return
	}

	asked.Label = strings.TrimSpace(asked.Label)
	switch {
	case asked.Port < 1 || asked.Port > protocol.MaxPort:
		fail(writer, http.StatusUnprocessableEntity, "name a port between 1 and 65535")
		return
	case len([]rune(asked.Label)) > protocol.MaxServerLabel:
		fail(writer, http.StatusUnprocessableEntity, fmt.Sprintf("give a label of at most %d characters", protocol.MaxServerLabel))
		return
	}

	s.answered(writer, func() (json.RawMessage, error) { return s.show(request.Context(), asked) })
}

func (s *Server) published(writer http.ResponseWriter, request *http.Request) {
	if s.publish == nil || s.attach == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot publish an artifact")
		return
	}

	var handed protocol.HandedArtifact
	if err := json.NewDecoder(http.MaxBytesReader(writer, request.Body, protocol.MaxArtifactBodyBytes)).Decode(&handed); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable artifact")
		return
	}

	switch {
	case strings.TrimSpace(handed.File.Name) == "":
		fail(writer, http.StatusUnprocessableEntity, "name the file to publish")
		return
	case len(handed.File.Data) > protocol.MaxHandoverFileBytes:
		fail(writer, http.StatusUnprocessableEntity, fmt.Sprintf("%s is larger than %d MB", handed.File.Name, protocol.MaxHandoverFileBytes/1024/1024))
		return
	}

	s.answered(writer, func() (json.RawMessage, error) {
		id, err := s.attach(request.Context(), handed.File)
		if err != nil {
			return nil, err
		}

		return s.publish(request.Context(), protocol.ArtifactPublication{Title: strings.TrimSpace(handed.Title), File: id})
	})
}

func (s *Server) corrections(writer http.ResponseWriter, request *http.Request) {
	if s.corrected == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot get the corrections of a maintenance task")
		return
	}

	s.answered(writer, func() (json.RawMessage, error) { return s.corrected(request.Context()) })
}

func (s *Server) maintenanceChecked(writer http.ResponseWriter, request *http.Request) {
	if s.checked == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot record a maintenance check")
		return
	}

	var check protocol.MaintenanceCheck
	if err := json.NewDecoder(io.LimitReader(request.Body, maxInput)).Decode(&check); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable maintenance check")
		return
	}

	if because := unfitCheck(check); because != "" {
		fail(writer, http.StatusUnprocessableEntity, because)
		return
	}

	s.answered(writer, func() (json.RawMessage, error) { return s.checked(request.Context(), check) })
}

func unfitCheck(check protocol.MaintenanceCheck) string {
	if strings.TrimSpace(check.Command) == "" {
		return "say which command checked the corrections"
	}

	for _, result := range check.Results {
		switch {
		case strings.TrimSpace(result.CorrectionID) == "":
			return "say which correction each result is for"
		case !protocol.IsMaintenanceOutcome(result.Outcome):
			return fmt.Sprintf("%q is no outcome: use one of %s", result.Outcome, strings.Join(protocol.MaintenanceOutcomes, ", "))
		}
	}

	return ""
}

func (s *Server) forgotten(writer http.ResponseWriter, request *http.Request) {
	if s.forget == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot propose to forget a memory")
		return
	}

	var forgotten protocol.ForgetRequest
	if err := json.NewDecoder(io.LimitReader(request.Body, maxInput)).Decode(&forgotten); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable request to forget")
		return
	}

	if !protocol.IsMemoryKey(forgotten.Key) || strings.TrimSpace(forgotten.Because) == "" {
		fail(writer, http.StatusUnprocessableEntity, "say which memory by its key, like delivery/upload-retries, and why it is wrong")
		return
	}

	s.answered(writer, func() (json.RawMessage, error) { return s.forget(request.Context(), forgotten) })
}

func (s *Server) touchedPaths(writer http.ResponseWriter, request *http.Request) {
	var touched protocol.TouchedRequest
	if err := json.NewDecoder(io.LimitReader(request.Body, maxInput)).Decode(&touched); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable paths")
		return
	}

	answer := protocol.TouchedAnswer{}
	if s.touched != nil {
		answer.Context = s.touched(request.Context(), touched.Paths)
	}

	s.answered(writer, func() (json.RawMessage, error) { return json.Marshal(answer) })
}

func (s *Server) proposed(writer http.ResponseWriter, request *http.Request) {
	if s.propose == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot propose a candidate: only a search's runs do")
		return
	}

	var proposal protocol.CandidateProposal
	if err := json.NewDecoder(io.LimitReader(request.Body, maxInput)).Decode(&proposal); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable candidate")
		return
	}

	if !protocol.IsCandidateName(proposal.Name) {
		fail(writer, http.StatusUnprocessableEntity, fmt.Sprintf(
			"%q cannot name a candidate: a name is a slug of lowercase letters, digits and hyphens, starting with a letter or digit, at most 63 characters", proposal.Name,
		))
		return
	}

	if strings.TrimSpace(proposal.Hypothesis) == "" {
		fail(writer, http.StatusUnprocessableEntity, "say what you expect the candidate to change")
		return
	}

	if !jsonObject(proposal.Station) {
		fail(writer, http.StatusUnprocessableEntity, "the station block is a JSON object, as the line resource contains a station")
		return
	}

	answer, err := s.propose(request.Context(), proposal)
	s.relayed(writer, answer, err)
}

// relayed answers like answered, but hands on the field errors Spotlight found so the agent can fix them.
func (s *Server) relayed(writer http.ResponseWriter, answer json.RawMessage, err error) {
	var found unfit
	if err != nil && errors.As(err, &found) {
		if errs, ok := found.InvalidFields(); ok {
			writer.Header().Set("Content-Type", "application/problem+json")
			writer.WriteHeader(http.StatusUnprocessableEntity)
			_ = json.NewEncoder(writer).Encode(protocol.FieldErrors{Errors: errs})
			return
		}
	}

	s.answered(writer, func() (json.RawMessage, error) { return answer, err })
}

func (s *Server) submitted(writer http.ResponseWriter, request *http.Request) {
	if s.submit == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot submit a result: only an assist session does")
		return
	}

	body, err := io.ReadAll(io.LimitReader(request.Body, maxInput+1))
	if err != nil || len(body) > maxInput {
		fail(writer, http.StatusRequestEntityTooLarge, fmt.Sprintf("the result is larger than %d MB: submit a smaller one", maxInput>>20))
		return
	}

	var submission protocol.AssistSubmission
	if err := json.Unmarshal(body, &submission); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable result: post {\"result\": <JSON>}")
		return
	}

	if len(submission.Result) == 0 || string(submission.Result) == "null" {
		fail(writer, http.StatusUnprocessableEntity, "submit a JSON value: the briefing says what the result contains")
		return
	}

	answer, err := s.submit(request.Context(), submission.Result)
	s.relayed(writer, answer, err)
}

func (s *Server) decided(writer http.ResponseWriter, request *http.Request) {
	if s.decide == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot record a decision")
		return
	}

	var decision protocol.ProposedDecision
	if err := json.NewDecoder(io.LimitReader(request.Body, maxInput)).Decode(&decision); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable decision")
		return
	}

	decision.Kind = strings.TrimSpace(decision.Kind)
	decision.Title = strings.TrimSpace(decision.Title)
	decision.Why = strings.TrimSpace(decision.Why)

	if because := unfitDecision(decision); because != "" {
		fail(writer, http.StatusUnprocessableEntity, because)
		return
	}

	if decision.Alternatives == nil {
		decision.Alternatives = []string{}
	}
	if decision.Paths == nil {
		decision.Paths = []string{}
	}

	answer, err := s.decide(request.Context(), decision)
	s.relayed(writer, answer, err)
}

func unfitDecision(decision protocol.ProposedDecision) string {
	switch {
	case !protocol.IsDecisionKind(decision.Kind):
		return fmt.Sprintf("%q is no kind of decision: a kind is one of %s", decision.Kind, strings.Join(protocol.DecisionKinds, ", "))
	case decision.Title == "":
		return "name the decision in a short title"
	case textLength(decision.Title) > protocol.MaxDecisionTitle:
		return fmt.Sprintf("the title is %d characters and the limit is %d: say it shorter", textLength(decision.Title), protocol.MaxDecisionTitle)
	case decision.Why == "":
		return "say why you decided it"
	case textLength(decision.Why) > protocol.MaxDecisionWhy:
		return fmt.Sprintf("the reason is %d characters and the limit is %d: say it shorter", textLength(decision.Why), protocol.MaxDecisionWhy)
	case len(decision.Alternatives) > protocol.MaxDecisionAlternatives:
		return fmt.Sprintf("you weighed %d alternatives and the limit is %d: name the ones that matter", len(decision.Alternatives), protocol.MaxDecisionAlternatives)
	case len(decision.Paths) > protocol.MaxDecisionPaths:
		return fmt.Sprintf("you named %d paths and the limit is %d: name the files the decision bears on most", len(decision.Paths), protocol.MaxDecisionPaths)
	}

	for _, alternative := range decision.Alternatives {
		if strings.TrimSpace(alternative) == "" {
			return "an alternative is empty: say what else you weighed"
		}
		if textLength(alternative) > protocol.MaxDecisionAlternative {
			return fmt.Sprintf("an alternative is %d characters and the limit is %d: say it shorter", textLength(alternative), protocol.MaxDecisionAlternative)
		}
	}

	for _, each := range decision.Paths {
		if strings.TrimSpace(each) == "" {
			return "a path is empty: name a file the decision bears on"
		}
	}

	return ""
}

func textLength(text string) int {
	return len(utf16.Encode([]rune(strings.TrimSpace(text))))
}

func (s *Server) caused(writer http.ResponseWriter, request *http.Request) {
	if s.cause == nil {
		fail(writer, http.StatusNotImplemented, "this run cannot record a cause: only a search's runs do")
		return
	}

	var record protocol.CauseRecord
	if err := json.NewDecoder(io.LimitReader(request.Body, maxInput)).Decode(&record); err != nil {
		fail(writer, http.StatusBadRequest, "unreadable cause")
		return
	}

	if strings.TrimSpace(record.TaskID) == "" {
		fail(writer, http.StatusUnprocessableEntity, "name the task the cause is for")
		return
	}

	if !protocol.IsFailureCause(record.Cause) {
		fail(writer, http.StatusUnprocessableEntity, fmt.Sprintf(
			"%q is no cause: a cause is one of %s", record.Cause, strings.Join(protocol.FailureCauses, ", "),
		))
		return
	}

	if strings.TrimSpace(record.Evidence) == "" {
		fail(writer, http.StatusUnprocessableEntity, "say what in the runs shows the cause")
		return
	}

	s.answered(writer, func() (json.RawMessage, error) { return s.cause(request.Context(), record) })
}

func jsonObject(raw json.RawMessage) bool {
	var object map[string]json.RawMessage
	return json.Unmarshal(raw, &object) == nil && object != nil
}

func (s *Server) answered(writer http.ResponseWriter, call func() (json.RawMessage, error)) {
	answer, err := call()
	if err != nil {
		var rejected messageError
		if errors.As(err, &rejected) {
			if because, ok := rejected.ClientErrorMessage(); ok {
				fail(writer, http.StatusUnprocessableEntity, because)
				return
			}
		}

		fail(writer, http.StatusBadGateway, err.Error())
		return
	}

	writer.Header().Set("Content-Type", "application/json")
	writer.WriteHeader(http.StatusOK)
	_, _ = writer.Write(answer)
}

const unopenedPullRequest = "the task has no pull request, and this station opens it: " +
	"open it with `spotlight tools call pull-request --title \"…\" --body \"…\"`, then hand over as done again"

const askedBeforeOpening = "the task has no pull request, and this station opens it: " +
	"open it with `spotlight tools call pull-request --title \"…\" --body \"…\"` and hand over as done, " +
	"or hand over to review again if a person must decide first"

const askedAgain = "a person already answered this ask: act on their answer, and hand over to review again only with a new question"

func (s *Server) asksAgain(suggest, note string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.answer == nil || !strings.EqualFold(s.answer.Next, protocol.HandoverReview) ||
		!strings.EqualFold(s.answer.Suggest, suggest) || !sameWords(s.answer.Note, note) {
		return false
	}

	s.answer = nil

	return true
}

func sameWords(a, b string) bool {
	return strings.EqualFold(strings.Join(strings.Fields(a), " "), strings.Join(strings.Fields(b), " "))
}

func (s *Server) withoutPullRequest() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.owesPR && !s.openedPR
}

func (s *Server) tellPullRequest() {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.toldPR = true
}

func (s *Server) asksBeforeOpening() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.owesPR || s.openedPR || s.toldPR {
		return false
	}

	s.toldPR = true

	return true
}

func (s *Server) option(next string) (string, bool) {
	for _, allowed := range s.options {
		if strings.EqualFold(next, allowed) {
			return allowed, true
		}
	}

	return "", false
}

func suggestion(suggest, next string) (string, bool) {
	if strings.TrimSpace(suggest) == "" {
		return "", true
	}

	if !strings.EqualFold(next, protocol.HandoverReview) {
		return "", false
	}

	for _, word := range []string{protocol.HandoverDone, protocol.HandoverElsewhere} {
		if strings.EqualFold(strings.TrimSpace(suggest), word) {
			return word, true
		}
	}

	return "", false
}

func noteLength(note string) int {
	return textLength(note)
}

func fail(writer http.ResponseWriter, status int, because string) {
	writer.Header().Set("Content-Type", "text/plain; charset=utf-8")
	writer.WriteHeader(status)
	_, _ = writer.Write([]byte(because + "\n"))
}
