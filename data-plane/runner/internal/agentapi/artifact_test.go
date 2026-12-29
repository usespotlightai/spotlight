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

func publishing(t *testing.T, attachErr error) (*agentapi.Server, *[]protocol.ArtifactPublication) {
	t.Helper()

	server := serve(t)
	var published []protocol.ArtifactPublication
	server.Attachments(func(_ context.Context, file protocol.HandedFile) (string, error) {
		return "file_" + file.Name, attachErr
	})
	server.Artifacts(func(_ context.Context, publication protocol.ArtifactPublication) (json.RawMessage, error) {
		published = append(published, publication)
		return json.Marshal(protocol.PublishedArtifact{Title: publication.Title, Version: 1})
	})

	return server, &published
}

const aReport = `{"title":" Report ","file":{"name":"report.html","data":"PGgxPg=="}}`

func TestUploadsTheFileAndPublishesItByItsID(t *testing.T) {
	server, published := publishing(t, nil)

	status, body := postTo(t, server, protocol.AgentAPIArtifactsPath, server.Token(), aReport)

	if status != http.StatusOK || !strings.Contains(body, `"version":1`) {
		t.Fatalf("status = %d: %s", status, body)
	}
	if len(*published) != 1 || (*published)[0] != (protocol.ArtifactPublication{Title: "Report", File: "file_report.html"}) {
		t.Errorf("published %+v", *published)
	}
}

func TestPublishesNothingWhenTheUploadFails(t *testing.T) {
	server, published := publishing(t, errors.New("storage answered 403 Forbidden"))

	status, body := postTo(t, server, protocol.AgentAPIArtifactsPath, server.Token(), aReport)

	if status != http.StatusBadGateway || !strings.Contains(body, "403 Forbidden") || len(*published) != 0 {
		t.Errorf("status = %d, published %+v: %s", status, *published, body)
	}
}

func TestRejectsAnArtifactWithoutAFile(t *testing.T) {
	server, published := publishing(t, nil)

	for body, wanted := range map[string]int{
		`{"title":"Report"}`: http.StatusUnprocessableEntity,
		`nonsense`:           http.StatusBadRequest,
	} {
		if status, _ := postTo(t, server, protocol.AgentAPIArtifactsPath, server.Token(), body); status != wanted {
			t.Errorf("%s: status = %d", body, status)
		}
	}
	if len(*published) != 0 {
		t.Errorf("published %+v", *published)
	}
}

func TestARunThatCannotPublishSaysSo(t *testing.T) {
	server := serve(t)

	if status, _ := postTo(t, server, protocol.AgentAPIArtifactsPath, server.Token(), aReport); status != http.StatusNotImplemented {
		t.Errorf("status = %d", status)
	}
}
