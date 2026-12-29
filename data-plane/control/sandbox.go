package control

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strconv"

	"usespotlight.ai/data-plane/protocol"
)

type Sandbox struct {
	client *Client
	id     string
}

func ForSandbox(baseURL, sandboxID, token string) (*Sandbox, error) {
	if sandboxID == "" || token == "" {
		return nil, fmt.Errorf("the sandbox has no id or credential")
	}

	client, err := New(baseURL, token)
	if err != nil {
		return nil, err
	}

	return &Sandbox{client: client, id: sandboxID}, nil
}

func (s *Sandbox) ID() string { return s.id }

func (s *Sandbox) Through(transport http.RoundTripper) {
	s.client.Through(transport)
}

func (s *Sandbox) archivePath() string {
	return fmt.Sprintf("/api/sandboxes/%s/working-copy-archive", url.PathEscape(s.id))
}

func (s *Sandbox) WorkingCopyArchive(ctx context.Context) (*protocol.StoredArchive, error) {
	var stored protocol.StoredArchive
	status, err := s.client.request(ctx, http.MethodGet, s.archivePath(), nil, &stored)
	if err != nil {
		return nil, fmt.Errorf("read the working copy the sandbox restores: %w", err)
	}
	if status == http.StatusNoContent {
		return nil, nil
	}

	return &stored, nil
}

func (s *Sandbox) GrantArchive(ctx context.Context, request protocol.ArchiveRequest) (protocol.ArchiveGrant, error) {
	var granted protocol.ArchiveGrant
	if err := s.client.do(ctx, http.MethodPost, s.archivePath(), request, &granted); err != nil {
		return protocol.ArchiveGrant{}, fmt.Errorf("request a sandbox archive: %w", err)
	}

	return granted, nil
}

func (s *Sandbox) CompleteArchive(ctx context.Context, archiveID string) error {
	path := s.archivePath() + "/" + url.PathEscape(archiveID) + "/complete"

	if err := s.client.do(ctx, http.MethodPost, path, nil, nil); err != nil {
		return fmt.Errorf("complete the sandbox archive: %w", err)
	}

	return nil
}

func (s *Sandbox) archiveLeasePath(runID string) string {
	return fmt.Sprintf("/api/sandboxes/%s/archive-leases/%s", url.PathEscape(s.id), url.PathEscape(runID))
}

func (s *Sandbox) HoldArchiveLease(ctx context.Context, runID string, attempt int) error {
	lease := struct {
		Attempt int `json:"attempt"`
	}{Attempt: attempt}

	if err := s.client.renew(ctx, http.MethodPut, s.archiveLeasePath(runID), lease, nil); err != nil {
		return fmt.Errorf("hold the sandbox for the archive: %w", err)
	}

	return nil
}

func (s *Sandbox) ReleaseArchiveLease(ctx context.Context, runID string, attempt int) error {
	path := s.archiveLeasePath(runID) + "?attempt=" + strconv.Itoa(attempt)
	if err := s.client.do(ctx, http.MethodDelete, path, nil, nil); err != nil {
		return fmt.Errorf("release the sandbox after the archive: %w", err)
	}

	return nil
}

func (s *Sandbox) AppendEvents(ctx context.Context, runID string, events []protocol.Event) error {
	if len(events) == 0 {
		return nil
	}

	batch := struct {
		Events []protocol.Event `json:"events"`
	}{Events: events}

	if err := s.client.do(ctx, http.MethodPost, s.archiveLeasePath(runID)+"/events", batch, nil); err != nil {
		return fmt.Errorf("append the archive's events: %w", err)
	}

	return nil
}

func (s *Sandbox) ReportPorts(ctx context.Context, ports []protocol.SandboxPort) error {
	if ports == nil {
		ports = []protocol.SandboxPort{}
	}
	path := fmt.Sprintf("/api/sandboxes/%s/ports", url.PathEscape(s.id))

	if err := s.client.do(ctx, http.MethodPut, path, protocol.SandboxPorts{Ports: ports}, nil); err != nil {
		return fmt.Errorf("report the sandbox's listening ports: %w", err)
	}

	return nil
}

func (s *Sandbox) KeptServers(ctx context.Context) ([]protocol.KeptServer, error) {
	path := fmt.Sprintf("/api/sandboxes/%s/servers", url.PathEscape(s.id))

	var kept protocol.KeptServers
	if _, err := s.client.request(ctx, http.MethodGet, path, nil, &kept); err != nil {
		return nil, fmt.Errorf("read the servers earlier sandboxes kept: %w", err)
	}

	return kept.Servers, nil
}

func (s *Sandbox) KeepServers(ctx context.Context, servers []protocol.KeptServer) error {
	path := fmt.Sprintf("/api/sandboxes/%s/servers", url.PathEscape(s.id))

	if err := s.client.do(ctx, http.MethodPut, path, protocol.KeptServers{Servers: servers}, nil); err != nil {
		return fmt.Errorf("record the servers the last run left: %w", err)
	}

	return nil
}
