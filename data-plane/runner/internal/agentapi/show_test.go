package agentapi_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/agentapi"
)

func showing(t *testing.T) (*agentapi.Server, *[]protocol.ShowRequest) {
	t.Helper()

	server := serve(t)
	var shown []protocol.ShowRequest
	server.Servers(func(_ context.Context, asked protocol.ShowRequest) (json.RawMessage, error) {
		shown = append(shown, asked)
		return json.Marshal(protocol.KeptServer{SandboxPort: protocol.SandboxPort{Port: asked.Port}, Label: asked.Label})
	})

	return server, &shown
}

func TestShowsAServerWithItsLabel(t *testing.T) {
	server, shown := showing(t)

	status, body := postTo(t, server, protocol.AgentAPIShowPath, server.Token(), `{"port":5173,"label":"  Web app "}`)

	if status != http.StatusOK || !strings.Contains(body, `"label":"Web app"`) {
		t.Fatalf("status = %d: %s", status, body)
	}
	if len(*shown) != 1 || (*shown)[0] != (protocol.ShowRequest{Port: 5173, Label: "Web app"}) {
		t.Errorf("shown %+v", *shown)
	}
}

func TestRejectsAServerWithNoPortOrALongLabel(t *testing.T) {
	server, shown := showing(t)

	for _, body := range []string{`{"label":"Web app"}`, `{"port":70000}`, `{"port":5173,"label":"` + strings.Repeat("a", protocol.MaxServerLabel+1) + `"}`} {
		if status, _ := postTo(t, server, protocol.AgentAPIShowPath, server.Token(), body); status != http.StatusUnprocessableEntity {
			t.Errorf("%s: status = %d", body, status)
		}
	}
	if len(*shown) != 0 {
		t.Errorf("shown %+v", *shown)
	}
}

func TestARunThatCannotShowAServerSaysSo(t *testing.T) {
	server := serve(t)

	if status, _ := postTo(t, server, protocol.AgentAPIShowPath, server.Token(), `{"port":5173}`); status != http.StatusNotImplemented {
		t.Errorf("status = %d", status)
	}
}
