package agent

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func publishingTo(t *testing.T, status int, answer string) *[]protocol.HandedArtifact {
	t.Helper()

	var received []protocol.HandedArtifact
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path != protocol.AgentAPIArtifactsPath || request.Header.Get("Authorization") != "Bearer token" {
			t.Errorf("asked %s with %q", request.URL.Path, request.Header.Get("Authorization"))
		}
		var handed protocol.HandedArtifact
		if err := json.NewDecoder(request.Body).Decode(&handed); err != nil {
			t.Error(err)
		}
		received = append(received, handed)
		writer.WriteHeader(status)
		_, _ = io.WriteString(writer, answer)
	}))
	t.Cleanup(server.Close)
	t.Setenv(protocol.AgentAPIURLVar, server.URL+"/")
	t.Setenv(protocol.AgentAPITokenVar, "token")

	return &received
}

func pageIn(t *testing.T) string {
	t.Helper()

	path := filepath.Join(t.TempDir(), "report.html")
	if err := os.WriteFile(path, []byte("<h1>Report</h1>"), 0o600); err != nil {
		t.Fatal(err)
	}

	return path
}

func TestPublishesAFileWithItsTitle(t *testing.T) {
	received := publishingTo(t, http.StatusOK, `{"title":"Report","version":2,"sharedWithTeam":true}`)
	var out strings.Builder

	if err := run([]string{"artifact", "publish", pageIn(t), "--title", " Report "}, nil, &out); err != nil {
		t.Fatal(err)
	}

	if out.String() != "Published Report, version 2. The team can open it.\n" {
		t.Errorf("said %q", out.String())
	}
	if len(*received) != 1 {
		t.Fatalf("received %+v", *received)
	}
	handed := (*received)[0]
	if handed.Title != "Report" || handed.File.Name != "report.html" || handed.File.ContentType != "text/html" || string(handed.File.Data) != "<h1>Report</h1>" {
		t.Errorf("handed %+v", handed)
	}
}

func TestSaysThatAPrivateArtifactIsForThePersonOnly(t *testing.T) {
	publishingTo(t, http.StatusOK, `{"title":"report.html","version":1,"sharedWithTeam":false}`)
	var out strings.Builder

	if err := run([]string{"artifact", "publish", pageIn(t)}, nil, &out); err != nil {
		t.Fatal(err)
	}

	if !strings.Contains(out.String(), "Only the person in this chat can open it") {
		t.Errorf("said %q", out.String())
	}
}

func TestSaysWhyAnArtifactIsRefused(t *testing.T) {
	publishingTo(t, http.StatusUnprocessableEntity, "You cannot publish an artifact here: only an agent of the team can publish.")

	err := run([]string{"artifact", "publish", pageIn(t)}, nil, io.Discard)

	if err == nil || !strings.Contains(err.Error(), "only an agent of the team can publish") {
		t.Errorf("err = %v", err)
	}
}

func TestPublishesOneExistingFileOnly(t *testing.T) {
	received := publishingTo(t, http.StatusOK, `{}`)
	page := pageIn(t)

	for _, args := range [][]string{
		{"artifact"},
		{"artifact", "remove", page},
		{"artifact", "publish"},
		{"artifact", "publish", page, page},
		{"artifact", "publish", page, "--name", "Report"},
		{"artifact", "publish", filepath.Dir(page)},
		{"artifact", "publish", page + ".gone"},
	} {
		if err := run(args, nil, io.Discard); err == nil {
			t.Errorf("%v: no error", args)
		}
	}
	if len(*received) != 0 {
		t.Errorf("received %+v", *received)
	}
}
