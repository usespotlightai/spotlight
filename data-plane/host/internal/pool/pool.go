package pool

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"usespotlight.ai/data-plane/control"
	"usespotlight.ai/data-plane/host/internal/serve"
	"usespotlight.ai/data-plane/protocol"
)

type Client struct {
	control    *control.Client
	credential control.Credential
	base       string
	host       string
}

func New(baseURL string, credential control.Credential, host string) (*Client, error) {
	client, err := control.Authorized(baseURL, credential)
	if err != nil {
		return nil, err
	}

	return &Client{control: client, credential: credential, base: baseURL, host: host}, nil
}

func (c *Client) Credential() (protocol.HostCredential, error) {
	request, err := http.NewRequest(http.MethodPost, c.base, nil)
	if err != nil {
		return protocol.HostCredential{}, err
	}
	if err := c.credential.Authorize(request); err != nil {
		return protocol.HostCredential{}, err
	}
	return protocol.HostCredential{
		Authorization: request.Header.Get("Authorization"),
		Trust:         request.Header.Get(protocol.TrustHeader),
	}, nil
}

func (c *Client) ForRun(assignment protocol.Assignment) (serve.RunClient, error) {
	return control.ForRun(c.base, assignment)
}

func (c *Client) Requirements(ctx context.Context) (protocol.HostRequirements, error) {
	var out protocol.HostRequirements
	if _, err := c.control.Request(ctx, http.MethodGet, "/api/hosts/requirements", nil, &out); err != nil {
		return protocol.HostRequirements{}, fmt.Errorf("read what to serve: %w", err)
	}

	return out, nil
}

func (c *Client) Claim(ctx context.Context, offer protocol.HostClaim) (*protocol.Assignment, error) {
	ctx, cancel := context.WithTimeout(ctx, control.PollTimeout+15*time.Second)
	defer cancel()

	var assignment protocol.Assignment
	offer.Host = c.host
	status, err := c.control.Request(ctx, http.MethodPost, "/api/hosts/claim", offer, &assignment)
	if err != nil {
		return nil, fmt.Errorf("claim: %w", err)
	}
	if status == http.StatusNoContent {
		return nil, nil
	}
	if assignment.StartsSandboxOnly() {
		if assignment.SandboxID == "" || assignment.SandboxToken == "" {
			return nil, fmt.Errorf("claim: the sandbox has no id or credential")
		}
		return &assignment, nil
	}
	if assignment.Token == "" || assignment.RunnerID == "" {
		return nil, fmt.Errorf("claim: the assignment has no one-run credential")
	}

	return &assignment, nil
}

func (c *Client) ClaimCall(ctx context.Context) (*protocol.HostCall, error) {
	return c.control.ClaimCall(ctx, c.host)
}

func (c *Client) RecordCallResponse(ctx context.Context, id string, response protocol.HostCallResponse) error {
	response.Host = c.host
	return c.control.RecordCallResponse(ctx, id, response)
}

func (c *Client) Heartbeat(ctx context.Context, heartbeat protocol.HostHeartbeat) (protocol.HeartbeatResponse, error) {
	var response protocol.HeartbeatResponse
	if _, err := c.control.Request(ctx, http.MethodPut, c.path(), heartbeat, &response); err != nil {
		return protocol.HeartbeatResponse{}, fmt.Errorf("send a heartbeat: %w", err)
	}

	return response, nil
}

func (c *Client) Deregister(ctx context.Context) error {
	if _, err := c.control.Request(ctx, http.MethodDelete, c.path(), nil, nil); err != nil {
		return fmt.Errorf("deregister: %w", err)
	}

	return nil
}

func (c *Client) WorkingCopyArchive(ctx context.Context, assignment protocol.Assignment) (*protocol.StoredArchive, error) {
	if assignment.SandboxID != "" {
		sandbox, err := control.ForSandbox(c.base, assignment.SandboxID, assignment.SandboxToken)
		if err != nil {
			return nil, err
		}
		return sandbox.WorkingCopyArchive(ctx)
	}

	if assignment.Work.Run == nil {
		return nil, nil
	}

	run, err := control.ForRun(c.base, assignment)
	if err != nil {
		return nil, err
	}
	return run.WorkingCopyArchive(ctx, assignment.Work.Run.ID)
}

func (c *Client) SnapshotRemovals(ctx context.Context) (protocol.SnapshotRemovals, error) {
	var out protocol.SnapshotRemovals
	if _, err := c.control.Request(ctx, http.MethodGet, "/api/hosts/snapshot-removals", nil, &out); err != nil {
		return protocol.SnapshotRemovals{}, fmt.Errorf("read the snapshots to remove: %w", err)
	}

	return out, nil
}

func (c *Client) ForgetSnapshotRemoval(ctx context.Context, archiveID string) error {
	path := "/api/hosts/snapshot-removals/" + url.PathEscape(archiveID)
	if _, err := c.control.Request(ctx, http.MethodDelete, path, nil, nil); err != nil {
		return fmt.Errorf("say the snapshot is removed: %w", err)
	}

	return nil
}

func (c *Client) BuildBase(ctx context.Context, order protocol.BaseBuildRequest) (protocol.BaseBuild, error) {
	var out protocol.BaseBuild
	if _, err := c.control.Request(ctx, http.MethodPost, "/api/hosts/bases", order, &out); err != nil {
		return protocol.BaseBuild{}, refused(err, "order the base")
	}

	return out, nil
}

func (c *Client) BaseBuild(ctx context.Context, id string) (protocol.BaseBuild, error) {
	var out protocol.BaseBuild
	if _, err := c.control.Request(ctx, http.MethodGet, basePath(id), nil, &out); err != nil {
		return protocol.BaseBuild{}, fmt.Errorf("read the base build: %w", err)
	}

	return out, nil
}

func (c *Client) ReportBaseBuild(ctx context.Context, id string, report protocol.BaseBuildReport) error {
	report.Host = c.host
	if _, err := c.control.Request(ctx, http.MethodPut, basePath(id), report, nil); err != nil {
		return fmt.Errorf("report the base build: %w", err)
	}

	return nil
}

func basePath(id string) string {
	return "/api/hosts/bases/" + url.PathEscape(id)
}

func refused(err error, doing string) error {
	var rejection *control.ResponseError
	if errors.As(err, &rejection) && rejection.Status == http.StatusUnprocessableEntity && rejection.Message != "" {
		return errors.New(rejection.Message)
	}
	return fmt.Errorf("%s: %w", doing, err)
}

func (c *Client) path() string {
	return "/api/hosts/" + url.PathEscape(c.host)
}
