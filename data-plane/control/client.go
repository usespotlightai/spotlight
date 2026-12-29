package control

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/telemetry"
)

const (
	PollTimeout     = 10 * time.Second
	CallPollTimeout = 25 * time.Second
)

var errClimbs = errors.New("a name in the address of a call to the control plane may not be . or ..")

var ErrUnauthorized = errors.New("the control plane did not accept the credential")

var (
	ErrCallSecretsTaken   = errors.New("the call's secrets were redeemed already or the call is not this host's")
	ErrCallSecretsExpired = errors.New("the call's secrets can no longer be redeemed")
)

type ResponseError struct {
	Status  int
	Reason  string
	Message string
	Errors  []protocol.FieldError
	Err     error
}

func (r *ResponseError) Error() string { return r.Err.Error() }

func (r *ResponseError) StatusCode() int { return r.Status }

func (r *ResponseError) IsClientError() bool {
	switch r.Status {
	case http.StatusBadRequest, http.StatusNotFound, http.StatusConflict, http.StatusUnprocessableEntity:
		return true
	}

	return false
}

func (r *ResponseError) ClientErrorMessage() (string, bool) {
	if !r.IsClientError() {
		return "", false
	}

	return r.Message, r.Message != ""
}

func (r *ResponseError) InvalidFields() ([]protocol.FieldError, bool) {
	return r.Errors, r.Status == http.StatusUnprocessableEntity && protocol.HasErrors(r.Errors)
}

func (r *ResponseError) Unwrap() error { return r.Err }

func (r *ResponseError) IsNotFound() bool { return r.Status == http.StatusNotFound }

func (r *ResponseError) RunNoLongerLeased() bool {
	return r.IsNotFound() || errors.Is(r.Err, ErrUnauthorized)
}

func CheckLeaseLost(err error) bool {
	var rejection *ResponseError
	return errors.As(err, &rejection) && rejection.IsClientError() && rejection.Status != http.StatusConflict
}

func HasReason(err error, reason string) bool {
	var rejection *ResponseError
	return errors.As(err, &rejection) && rejection.Reason == reason
}

type Credential interface {
	Authorize(request *http.Request) error
}

type Bearer string

func (b Bearer) Authorize(request *http.Request) error {
	request.Header.Set("Authorization", "Bearer "+string(b))
	return nil
}

type NoCredential struct{}

func (NoCredential) Authorize(*http.Request) error { return nil }

type Client struct {
	base       *url.URL
	credential Credential
	token      string
	http       *http.Client
	renewals   renewalConnections

	runnerID string
}

func New(baseURL, token string) (*Client, error) {
	client, err := Authorized(baseURL, Bearer(token))
	if err != nil {
		return nil, err
	}

	client.token = token
	return client, nil
}

func Authorized(baseURL string, credential Credential) (*Client, error) {
	base, err := url.Parse(baseURL)
	if err != nil || base.Scheme == "" || base.Host == "" {
		return nil, fmt.Errorf("control plane url %q is not absolute", baseURL)
	}

	return &Client{
		base:       base,
		credential: credential,
		http:       &http.Client{Timeout: 2 * time.Minute},
	}, nil
}

func (c *Client) RunnerID() string { return c.runnerID }

func (c *Client) Token() string { return c.token }

func (c *Client) Register(ctx context.Context, in protocol.Registration) error {
	var out protocol.RegisterResponse
	if err := c.do(ctx, http.MethodPost, "/api/runners/register", in, &out); err != nil {
		return fmt.Errorf("register: %w", err)
	}
	if out.RunnerID == "" {
		return fmt.Errorf("register: control plane returned no runner id")
	}

	c.runnerID = out.RunnerID
	return nil
}

func (c *Client) HarnessProbes(ctx context.Context) ([]protocol.HarnessProbe, error) {
	var out []protocol.HarnessProbe
	if err := c.do(ctx, http.MethodGet, "/api/runners/harnesses", nil, &out); err != nil {
		return nil, fmt.Errorf("read the harness probes: %w", err)
	}

	return out, nil
}

func (c *Client) UseTool(
	ctx context.Context, runID, name string, input json.RawMessage,
) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/tools/%s", url.PathEscape(runID), url.PathEscape(name))

	if err := c.do(ctx, http.MethodPost, path, input, &out); err != nil {
		return nil, fmt.Errorf("use %s: %w", name, err)
	}

	return out, nil
}

func (c *Client) AskPermission(
	ctx context.Context, runID string, asked protocol.PermissionRequest,
) (protocol.PermissionResponse, error) {
	var out protocol.PermissionResponse
	path := fmt.Sprintf("/api/runs/%s/permissions", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodPost, path, asked, &out); err != nil {
		return protocol.PermissionResponse{}, fmt.Errorf("ask for permission: %w", err)
	}

	return out, nil
}

func (c *Client) ReplyToReviewComment(
	ctx context.Context, runID string, reply protocol.ReviewCommentReply,
) (protocol.ReviewCommentReplied, error) {
	var out protocol.ReviewCommentReplied
	path := fmt.Sprintf("/api/runs/%s/review-comment-replies", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodPost, path, reply, &out); err != nil {
		return protocol.ReviewCommentReplied{}, fmt.Errorf("reply to a review comment: %w", err)
	}

	return out, nil
}

func (c *Client) Trace(
	ctx context.Context, runID, taskID string,
) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/trace/%s", url.PathEscape(runID), url.PathEscape(taskID))

	if err := c.do(ctx, http.MethodGet, path, nil, &out); err != nil {
		return nil, fmt.Errorf("read a trace: %w", err)
	}

	return out, nil
}

func (c *Client) History(
	ctx context.Context, runID string, request protocol.HistoryRequest,
) (json.RawMessage, error) {
	query := url.Values{"station": {request.Station}}
	for name, value := range map[string]string{
		"line": request.Line, "fingerprint": request.Fingerprint, "outcome": request.Outcome, "since": request.Since,
	} {
		if value != "" {
			query.Set(name, value)
		}
	}
	if request.Last > 0 {
		query.Set("last", strconv.Itoa(request.Last))
	}

	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/history?%s", url.PathEscape(runID), query.Encode())

	if err := c.do(ctx, http.MethodGet, path, nil, &out); err != nil {
		var rejection *ResponseError
		if errors.As(err, &rejection) && rejection.IsNotFound() {
			rejection.Message = unknownStation(request)
		}
		return nil, fmt.Errorf("read the history of %s: %w", request.Station, err)
	}

	return out, nil
}

func (c *Client) SearchView(ctx context.Context, runID string) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/search-view", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodGet, path, nil, &out); err != nil {
		return nil, fmt.Errorf("read the search view: %w", err)
	}

	return out, nil
}

func unknownStation(request protocol.HistoryRequest) string {
	if request.Line != "" {
		return fmt.Sprintf("line %q has no station %q in this team", request.Line, request.Station)
	}

	return fmt.Sprintf("no line in this team has a station %q", request.Station)
}

func (c *Client) RecallMemories(
	ctx context.Context, runID, words string,
) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/memories/recall", url.PathEscape(runID))
	body := struct {
		Words string `json:"words"`
	}{Words: words}

	if err := c.do(ctx, http.MethodPost, path, body, &out); err != nil {
		return nil, fmt.Errorf("recall: %w", err)
	}

	return out, nil
}

func (c *Client) RecallMemory(
	ctx context.Context, runID, key string,
) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/memories/read", url.PathEscape(runID))
	body := struct {
		Key string `json:"key"`
	}{Key: key}

	if err := c.do(ctx, http.MethodPost, path, body, &out); err != nil {
		return nil, fmt.Errorf("recall %s: %w", key, err)
	}

	return out, nil
}

func (c *Client) MemoryFiles(ctx context.Context, runID string) ([]protocol.MemoryFile, error) {
	var out []protocol.MemoryFile
	path := fmt.Sprintf("/api/runs/%s/memory-files", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodGet, path, nil, &out); err != nil {
		return nil, fmt.Errorf("read the team's memory: %w", err)
	}

	return out, nil
}

func (c *Client) Remember(
	ctx context.Context, runID string, remembered protocol.RememberRequest,
) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/memories", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodPost, path, remembered, &out); err != nil {
		return nil, fmt.Errorf("remember: %w", err)
	}

	return out, nil
}

func (c *Client) Forget(
	ctx context.Context, runID string, forgotten protocol.ForgetRequest,
) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/memories/forget", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodPost, path, forgotten, &out); err != nil {
		return nil, fmt.Errorf("forget %s: %w", forgotten.Key, err)
	}

	return out, nil
}

func (c *Client) DeliveredMemories(ctx context.Context, runID string, keys []string) error {
	path := fmt.Sprintf("/api/runs/%s/memories/delivered", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodPost, path, protocol.DeliveredMemories{Keys: keys}, nil); err != nil {
		return fmt.Errorf("record the memories shown for paths the agent used: %w", err)
	}

	return nil
}

func (c *Client) MaintenanceCorrections(ctx context.Context, runID string) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/maintenance/corrections", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodGet, path, nil, &out); err != nil {
		return nil, fmt.Errorf("get the corrections of the maintenance task: %w", err)
	}

	return out, nil
}

func (c *Client) RecordMaintenanceCheck(
	ctx context.Context, runID string, check protocol.MaintenanceCheck,
) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/maintenance/checks", url.PathEscape(runID))

	sent := protocol.MaintenanceCheck{Command: check.Command, Results: make([]protocol.MaintenanceResult, 0, len(check.Results))}
	for _, each := range check.Results {
		if each.Paths == nil {
			each.Paths = []string{}
		}
		sent.Results = append(sent.Results, each)
	}

	if err := c.do(ctx, http.MethodPost, path, sent, &out); err != nil {
		return nil, fmt.Errorf("record the maintenance check: %w", err)
	}

	return out, nil
}

func (c *Client) ProposeCandidate(
	ctx context.Context, runID string, proposal protocol.CandidateProposal,
) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/search-candidates", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodPost, path, proposal, &out); err != nil {
		var rejection *ResponseError
		if errors.As(err, &rejection) {
			switch {
			case rejection.Message != "":
			case rejection.Status == http.StatusConflict:
				rejection.Message = "this iteration has proposed all the candidates it may, or this run is no longer the active run of the search"
			case rejection.IsNotFound():
				rejection.Message = "this run is no longer the active run of the search"
			}
		}
		return nil, fmt.Errorf("propose %s: %w", proposal.Name, err)
	}

	return out, nil
}

func (c *Client) RecordCause(
	ctx context.Context, runID string, record protocol.CauseRecord,
) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/failure-causes", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodPost, path, record, &out); err != nil {
		var rejection *ResponseError
		if errors.As(err, &rejection) {
			switch {
			case rejection.Message != "":
			case rejection.Status == http.StatusConflict:
				rejection.Message = "this run proposes candidates; only a run looking into why a search stalled records causes"
			case rejection.IsNotFound():
				rejection.Message = "this run is no longer the active run of the search, or the task is none it looks into"
			}
		}
		return nil, fmt.Errorf("record the cause of %s: %w", record.TaskID, err)
	}

	return out, nil
}

func (c *Client) SubmitAssistResult(
	ctx context.Context, runID string, result json.RawMessage,
) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/assist-result", url.PathEscape(runID))

	if err := c.doAgainWhenUnreachable(ctx, http.MethodPost, path, protocol.AssistSubmission{Result: result}, &out); err != nil {
		var rejection *ResponseError
		if errors.As(err, &rejection) && rejection.Message == "" && rejection.Status == http.StatusConflict {
			rejection.Message = "this run is no assist session, or its session took another result already or failed"
		}
		return nil, fmt.Errorf("submit the result: %w", err)
	}

	return out, nil
}

func (c *Client) ProposeDecisions(
	ctx context.Context, runID string, decisions []protocol.ProposedDecision,
) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/decisions", url.PathEscape(runID))

	sent := make([]protocol.ProposedDecision, 0, len(decisions))
	for _, each := range decisions {
		if each.Alternatives == nil {
			each.Alternatives = []string{}
		}
		if each.Paths == nil {
			each.Paths = []string{}
		}
		sent = append(sent, each)
	}

	if err := c.do(ctx, http.MethodPost, path, protocol.DecisionProposals{Decisions: sent}, &out); err != nil {
		return nil, fmt.Errorf("propose decisions: %w", err)
	}

	return out, nil
}

func (c *Client) Claim(ctx context.Context) (*protocol.ClaimResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, PollTimeout+15*time.Second)
	defer cancel()

	var claimed protocol.ClaimResponse
	const path = "/api/runners/claim"

	status, err := c.request(ctx, http.MethodPost, path, nil, &claimed)
	if err != nil {
		return nil, fmt.Errorf("claim: %w", err)
	}
	if status == http.StatusNoContent {
		return nil, nil
	}

	return &claimed, nil
}

func (c *Client) ClaimCall(ctx context.Context, host string) (*protocol.HostCall, error) {
	ctx, cancel := context.WithTimeout(ctx, CallPollTimeout+15*time.Second)
	defer cancel()

	var call protocol.HostCall
	body := protocol.HostCallClaim{Host: host}
	status, err := c.request(ctx, http.MethodPost, protocol.HostCallClaimPath, body, &call)
	if err != nil {
		return nil, fmt.Errorf("claim a call: %w", err)
	}
	if status == http.StatusNoContent {
		return nil, nil
	}
	if call.ID == "" || call.URL == "" {
		return nil, fmt.Errorf("claim a call: the control plane sent a call with no id or url")
	}

	return &call, nil
}

func (c *Client) RecordCallResponse(ctx context.Context, id string, response protocol.HostCallResponse) error {
	path := strings.Replace(protocol.HostCallResponsePath, "{id}", url.PathEscape(id), 1)
	if err := c.do(ctx, http.MethodPost, path, response, nil); err != nil {
		return fmt.Errorf("record the response of a call: %w", err)
	}

	return nil
}

func (c *Client) RedeemCallSecrets(
	ctx context.Context, id string, redeem protocol.HostCallSecretsRequest,
) (protocol.EgressSecrets, error) {
	var fetched protocol.EgressSecrets
	path := strings.Replace(protocol.HostCallSecretsPath, "{id}", url.PathEscape(id), 1)
	if err := c.do(ctx, http.MethodPost, path, redeem, &fetched); err != nil {
		return protocol.EgressSecrets{}, fmt.Errorf("redeem the call's secrets: %w", callSecretsRefusal(err))
	}

	return fetched, nil
}

func callSecretsRefusal(err error) error {
	var rejection *ResponseError
	if !errors.As(err, &rejection) {
		return err
	}

	switch rejection.Status {
	case http.StatusConflict:
		return fmt.Errorf("%w: %w", ErrCallSecretsTaken, err)
	case http.StatusGone:
		return fmt.Errorf("%w: %w", ErrCallSecretsExpired, err)
	}

	return err
}

func (c *Client) Messages(ctx context.Context, runID string) ([]protocol.Message, error) {
	path := fmt.Sprintf("/api/runs/%s/messages", url.PathEscape(runID))

	var messages []protocol.Message
	if err := c.do(ctx, http.MethodGet, path, nil, &messages); err != nil {
		return nil, fmt.Errorf("read the messages: %w", err)
	}

	return messages, nil
}

func (c *Client) AckMessages(ctx context.Context, runID string, upTo int) error {
	path := fmt.Sprintf("/api/runs/%s/messages/ack", url.PathEscape(runID))
	body := struct {
		UpTo int `json:"upTo"`
	}{UpTo: upTo}

	if err := c.do(ctx, http.MethodPost, path, body, nil); err != nil {
		return fmt.Errorf("acknowledge the messages: %w", err)
	}

	return nil
}

func (c *Client) RenewLease(ctx context.Context, runID string) (bool, error) {
	path := fmt.Sprintf("/api/runs/%s/lease", url.PathEscape(runID))

	var out struct {
		Stop bool `json:"stop"`
	}
	if err := c.renew(ctx, http.MethodPost, path, nil, &out); err != nil {
		return false, fmt.Errorf("renew lease: %w", err)
	}

	return out.Stop, nil
}

func (c *Client) AppendEvents(ctx context.Context, runID string, events []protocol.Event) error {
	if len(events) == 0 {
		return nil
	}

	batch := struct {
		Events []protocol.Event `json:"events"`
	}{Events: events}

	path := fmt.Sprintf("/api/runs/%s/events", url.PathEscape(runID))
	if err := c.do(ctx, http.MethodPost, path, batch, nil); err != nil {
		return fmt.Errorf("append events: %w", err)
	}
	return nil
}

func (c *Client) RecordImage(ctx context.Context, runID, image string) error {
	path := fmt.Sprintf("/api/runs/%s/image", url.PathEscape(runID))
	if err := c.do(ctx, http.MethodPost, path, protocol.RunImage{Image: image}, nil); err != nil {
		return fmt.Errorf("record the image: %w", err)
	}
	return nil
}

type leaseConflict struct{ error }

func (leaseConflict) RunNoLongerLeased() bool { return true }

func (l leaseConflict) Unwrap() error { return l.error }

func (c *Client) RevealSandboxEnv(ctx context.Context, runID string, attempt int) (protocol.SandboxEnv, error) {
	path := fmt.Sprintf("/api/runs/%s/sandbox-env", url.PathEscape(runID))

	var fetched protocol.SandboxEnv
	if err := c.do(ctx, http.MethodPost, path, protocol.SandboxEnvRequest{Attempt: attempt}, &fetched); err != nil {
		var rejection *ResponseError
		if errors.As(err, &rejection) && rejection.Status == http.StatusConflict {
			err = leaseConflict{err}
		}
		return protocol.SandboxEnv{}, fmt.Errorf("reveal the sandbox env: %w", err)
	}

	return fetched, nil
}

func (c *Client) Complete(ctx context.Context, runID string, done protocol.Completion) error {
	if err := done.Validate(); err != nil {
		return fmt.Errorf("complete: %w", err)
	}

	path := fmt.Sprintf("/api/runs/%s/completion", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodPost, path, done, nil); err != nil {
		return fmt.Errorf("complete: %w", err)
	}

	return nil
}

func (c *Client) Attachment(
	ctx context.Context, runID, attachmentID string, into io.Writer,
) error {
	path := fmt.Sprintf(
		"/api/runs/%s/attachments/%s",
		url.PathEscape(runID), url.PathEscape(attachmentID),
	)

	response, err := c.send(ctx, http.MethodGet, path, nil, nil)
	if err != nil {
		return fmt.Errorf("fetch an attachment: %w", err)
	}
	defer response.Body.Close()

	if response.StatusCode >= 300 {
		return fmt.Errorf("fetch an attachment: %w", statusError(http.MethodGet, path, response))
	}

	if _, err := io.Copy(into, response.Body); err != nil {
		return fmt.Errorf("fetch an attachment: %s %s: %w", http.MethodGet, path, err)
	}

	return nil
}

func (c *Client) WorkingCopyArchive(ctx context.Context, runID string) (*protocol.StoredArchive, error) {
	path := fmt.Sprintf("/api/runs/%s/working-copy-archive", url.PathEscape(runID))

	var stored protocol.StoredArchive
	status, err := c.request(ctx, http.MethodGet, path, nil, &stored)
	if err != nil {
		return nil, fmt.Errorf("read the working copy to restore: %w", err)
	}
	if status == http.StatusNoContent {
		return nil, nil
	}

	return &stored, nil
}

func (c *Client) GrantArchive(
	ctx context.Context, runID string, request protocol.ArchiveRequest,
) (protocol.ArchiveGrant, error) {
	path := fmt.Sprintf("/api/runs/%s/working-copy-archive", url.PathEscape(runID))

	var granted protocol.ArchiveGrant
	if err := c.do(ctx, http.MethodPost, path, request, &granted); err != nil {
		return protocol.ArchiveGrant{}, fmt.Errorf("request a working copy archive: %w", err)
	}

	return granted, nil
}

func (c *Client) GrantAttachment(
	ctx context.Context, runID string, request protocol.AttachmentRequest,
) (protocol.AttachmentGrant, error) {
	path := fmt.Sprintf("/api/runs/%s/attachments", url.PathEscape(runID))

	var granted protocol.AttachmentGrant
	if err := c.do(ctx, http.MethodPost, path, request, &granted); err != nil {
		return protocol.AttachmentGrant{}, fmt.Errorf("request an attachment upload: %w", err)
	}

	return granted, nil
}

func (c *Client) PublishArtifact(
	ctx context.Context, runID string, publication protocol.ArtifactPublication,
) (json.RawMessage, error) {
	var out json.RawMessage
	path := fmt.Sprintf("/api/runs/%s/artifacts", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodPost, path, publication, &out); err != nil {
		return nil, fmt.Errorf("publish the artifact: %w", err)
	}

	return out, nil
}

func (c *Client) CompleteArchive(ctx context.Context, runID, archiveID string) error {
	path := fmt.Sprintf(
		"/api/runs/%s/working-copy-archive/%s/complete",
		url.PathEscape(runID), url.PathEscape(archiveID),
	)

	if err := c.do(ctx, http.MethodPost, path, nil, nil); err != nil {
		return fmt.Errorf("complete the working copy archive: %w", err)
	}

	return nil
}

func (c *Client) RecordStartingPoint(ctx context.Context, runID string, point protocol.StartingPoint) error {
	path := fmt.Sprintf("/api/runs/%s/starting-point", url.PathEscape(runID))

	if err := c.do(ctx, http.MethodPost, path, point, nil); err != nil {
		return fmt.Errorf("say where the run started: %w", err)
	}

	return nil
}

func (c *Client) GenerateChangeStack(
	ctx context.Context, runID string, request protocol.ChangeStackGenerationRequest,
) error {
	path := fmt.Sprintf("/api/runs/%s/change-stacks", url.PathEscape(runID))

	if err := c.doAgainWhenUnreachable(ctx, http.MethodPost, path, request, nil); err != nil {
		return fmt.Errorf("hand over what a run changed: %w", err)
	}

	return nil
}

func checkPath(stackID string, recheck bool, rest string) string {
	path := fmt.Sprintf("/api/change-stacks/%s/checks%s", url.PathEscape(stackID), rest)
	if recheck {
		return path + "?recheck=true"
	}

	return path
}

func (c *Client) RecordChangeStackCheck(
	ctx context.Context, stackID string, recheck bool, checked protocol.StackCheckResult,
) error {
	path := checkPath(stackID, recheck, "")

	if err := c.do(ctx, http.MethodPost, path, checked, nil); err != nil {
		return fmt.Errorf("report a change stack check: %w", err)
	}

	return nil
}

func (c *Client) RenewCheckLease(ctx context.Context, stackID string, recheck bool) (bool, error) {
	path := checkPath(stackID, recheck, "/lease")

	var out struct {
		Stop bool `json:"stop"`
	}
	if err := c.renew(ctx, http.MethodPost, path, nil, &out); err != nil {
		return false, fmt.Errorf("renew the lease of a change stack check: %w", err)
	}

	return out.Stop, nil
}

func pushDiffPath(diffID, rest string) string {
	return fmt.Sprintf("/api/push-diffs/%s/%s", url.PathEscape(diffID), rest)
}

func (c *Client) RenewPushDiffLease(ctx context.Context, diffID string) (bool, error) {
	var out struct {
		Stop bool `json:"stop"`
	}
	if err := c.renew(ctx, http.MethodPost, pushDiffPath(diffID, "lease"), nil, &out); err != nil {
		return false, fmt.Errorf("renew the lease of a push diff: %w", err)
	}

	return out.Stop, nil
}

func (c *Client) RecordPushDiff(ctx context.Context, diffID, diff, base string) error {
	body := protocol.PushDiffResult{Diff: diff, Base: base}

	if err := c.do(ctx, http.MethodPost, pushDiffPath(diffID, "diff"), body, nil); err != nil {
		return fmt.Errorf("hand over the diff of a push: %w", err)
	}

	return nil
}

func (c *Client) FailPushDiff(ctx context.Context, diffID, reason string) error {
	body := protocol.PushDiffFailure{Reason: reason}

	if err := c.do(ctx, http.MethodPost, pushDiffPath(diffID, "failure"), body, nil); err != nil {
		return fmt.Errorf("say why a push could not be diffed: %w", err)
	}

	return nil
}

func (c *Client) FetchRunSecrets(ctx context.Context, recipient string) (protocol.EgressSecrets, error) {
	var fetched protocol.EgressSecrets
	body := protocol.EgressSecretsRequest{Recipient: recipient}
	if err := c.do(ctx, http.MethodPost, "/api/egress/secrets", body, &fetched); err != nil {
		return protocol.EgressSecrets{}, fmt.Errorf("fetch the run's secrets: %w", err)
	}

	return fetched, nil
}

func (c *Client) FetchHarnessKeys(ctx context.Context, recipient string) (protocol.EgressSecrets, error) {
	var fetched protocol.EgressSecrets
	body := protocol.EgressSecretsRequest{Recipient: recipient}
	if err := c.do(ctx, http.MethodPost, "/api/hosts/harness-keys", body, &fetched); err != nil {
		return protocol.EgressSecrets{}, fmt.Errorf("fetch the harness keys: %w", err)
	}

	return fetched, nil
}

func (c *Client) AuthorizeEgress(ctx context.Context, proxyCredential string) (protocol.EgressAuthorizeResponse, error) {
	var authorized protocol.EgressAuthorizeResponse
	body := protocol.EgressAuthorizeRequest{ProxyCredential: proxyCredential}
	if err := c.do(ctx, http.MethodPost, "/api/egress/authorize", body, &authorized); err != nil {
		return protocol.EgressAuthorizeResponse{}, fmt.Errorf("authorize a sandbox: %w", err)
	}

	return authorized, nil
}

func (c *Client) FetchRunSecretsFor(
	ctx context.Context, proxyCredential, recipient string,
) (protocol.EgressSecrets, error) {
	var fetched protocol.EgressSecrets
	body := protocol.EgressSecretsRequest{ProxyCredential: proxyCredential, Recipient: recipient}
	if err := c.do(ctx, http.MethodPost, "/api/egress/secrets", body, &fetched); err != nil {
		return protocol.EgressSecrets{}, fmt.Errorf("fetch a run's secrets: %w", err)
	}

	return fetched, nil
}

func (c *Client) ActiveRuns(ctx context.Context, proxyCredentials []string) ([]string, error) {
	var answer protocol.ActiveRunsResponse
	body := protocol.ActiveRunsRequest{ProxyCredentials: proxyCredentials}
	if err := c.do(ctx, http.MethodPost, "/api/egress/active-runs", body, &answer); err != nil {
		return nil, fmt.Errorf("read which runs are active: %w", err)
	}

	return answer.Active, nil
}

func (c *Client) RecordConnections(ctx context.Context, records []protocol.EgressConnection) error {
	body := protocol.EgressConnections{Records: records}
	if err := c.do(ctx, http.MethodPost, "/api/egress/connections", body, nil); err != nil {
		return fmt.Errorf("record connections: %w", err)
	}

	return nil
}

func (c *Client) Through(transport http.RoundTripper) {
	c.http.Transport = transport
}

func (c *Client) do(ctx context.Context, method, path string, in, out any) error {
	_, err := c.request(ctx, method, path, in, out)
	return err
}

// resendAfter spaces the tries of a call the control plane takes more than once with the same effect.
var resendAfter = []time.Duration{time.Second, 2 * time.Second, 4 * time.Second, 8 * time.Second, 16 * time.Second}

func (c *Client) doAgainWhenUnreachable(ctx context.Context, method, path string, in, out any) error {
	for try := 0; ; try++ {
		err := c.do(ctx, method, path, in, out)
		if try == len(resendAfter) || !unreachable(ctx, err) {
			return err
		}

		select {
		case <-ctx.Done():
			return err
		case <-time.After(resendAfter[try]):
		}
	}
}

func unreachable(ctx context.Context, err error) bool {
	if err == nil || ctx.Err() != nil {
		return false
	}

	var rejection *ResponseError
	if errors.As(err, &rejection) {
		switch rejection.Status {
		case http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
			return true
		}
		return false
	}

	var transport *url.Error
	if !errors.As(err, &transport) {
		return false
	}

	var network net.Error
	return errors.As(transport.Err, &network) || errors.Is(transport.Err, io.EOF) || errors.Is(transport.Err, io.ErrUnexpectedEOF)
}

func (c *Client) Request(ctx context.Context, method, path string, in, out any) (int, error) {
	return c.request(ctx, method, path, in, out)
}

func (c *Client) request(ctx context.Context, method, path string, in, out any) (int, error) {
	response, err := c.exchange(ctx, method, path, nil, in, out)
	if response == nil {
		return 0, err
	}
	return response.StatusCode, err
}

func (c *Client) RequestWith(ctx context.Context, method, path string, headers http.Header, in, out any) (http.Header, error) {
	response, err := c.exchange(ctx, method, path, headers, in, out)
	if response == nil {
		return nil, err
	}
	return response.Header, err
}

func (c *Client) exchange(ctx context.Context, method, path string, headers http.Header, in, out any) (*http.Response, error) {
	response, err := c.send(ctx, method, path, headers, in)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()

	if response.StatusCode >= 300 {
		return response, rejection(method, path, response)
	}

	if out != nil && response.StatusCode != http.StatusNoContent {
		if err := json.NewDecoder(response.Body).Decode(out); err != nil {
			return response, fmt.Errorf("%s %s: %w", method, path, err)
		}
	}

	return response, nil
}

// Whether a route holds a step to where it is or up. JoinPath or a server on the way would follow it to another route, and an agent chooses some of the names in a route.
func climbs(route string) bool {
	name, err := url.PathUnescape(route)
	if err != nil {
		return true
	}

	for _, step := range strings.FieldsFunc(name, func(r rune) bool { return r == '/' || r == '\\' }) {
		if step == "." || step == ".." {
			return true
		}
	}

	return false
}

func (c *Client) send(ctx context.Context, method, path string, headers http.Header, in any) (*http.Response, error) {
	var body io.Reader
	if in != nil {
		encoded, err := json.Marshal(in)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(encoded)
	}

	route, query, _ := strings.Cut(path, "?")
	if climbs(route) {
		return nil, errClimbs
	}

	target := c.base.JoinPath(route)
	target.RawQuery = query

	request, err := http.NewRequestWithContext(ctx, method, target.String(), body)
	if err != nil {
		return nil, err
	}
	for name, values := range headers {
		for _, value := range values {
			request.Header.Add(name, value)
		}
	}
	if err := c.credential.Authorize(request); err != nil {
		return nil, err
	}
	if in != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	if trace, ok := telemetry.TraceFrom(ctx); ok {
		request.Header.Set("traceparent", trace.Traceparent())
	}

	return c.http.Do(request)
}

const (
	maxDetail  = 4096
	maxProblem = 1 << 20
)

func rejection(method, path string, response *http.Response) error {
	read, _ := io.ReadAll(io.LimitReader(response.Body, maxProblem))

	var errorBody struct {
		Reason  string                `json:"reason"`
		Message json.RawMessage       `json:"message"`
		Detail  string                `json:"detail"`
		Errors  []protocol.FieldError `json:"errors"`
	}
	_ = json.Unmarshal(read, &errorBody)

	detail := read
	if len(detail) > maxDetail {
		detail = detail[:maxDetail]
	}

	err := fmt.Errorf("%s %s: %s: %s", method, path, response.Status, strings.TrimSpace(string(detail)))
	if response.StatusCode == http.StatusUnauthorized || response.StatusCode == http.StatusForbidden {
		err = fmt.Errorf("%w: %w", ErrUnauthorized, err)
	}

	message := messageOf(errorBody.Message)
	if message == "" {
		message = errorBody.Detail
	}

	return &ResponseError{
		Status: response.StatusCode, Reason: errorBody.Reason, Message: message, Errors: errorBody.Errors, Err: err,
	}
}

func messageOf(raw json.RawMessage) string {
	var one string
	if json.Unmarshal(raw, &one) == nil {
		return one
	}

	var many []string
	if json.Unmarshal(raw, &many) == nil {
		return strings.Join(many, "; ")
	}

	return ""
}

func statusError(method, path string, response *http.Response) error {
	detail, _ := io.ReadAll(io.LimitReader(response.Body, 1024))
	return fmt.Errorf(
		"%s %s: %s: %s",
		method, path, response.Status, strings.TrimSpace(string(detail)),
	)
}

func ForRun(baseURL string, assignment protocol.Assignment) (*Client, error) {
	client, err := New(baseURL, assignment.Token)
	if err != nil {
		return nil, err
	}

	client.runnerID = assignment.RunnerID
	return client, nil
}
