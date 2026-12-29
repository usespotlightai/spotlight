package prepare_test

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/localproxy"
)

// The runner's git proxy is on this machine. Egress can't reach it, so git must not go there through the relay.
func TestTheAgentsGitGoesStraightToTheGitProxy(t *testing.T) {
	agent := theAgent(t)
	for name, variables := range map[string][]string{
		"HTTPS alone":        {"HTTPS_PROXY"},
		"both in upper case": {"HTTPS_PROXY", "HTTP_PROXY"},
		"both in lower case": {"https_proxy", "http_proxy"},
		"every protocol":     {"ALL_PROXY"},
	} {
		t.Run(name, func(t *testing.T) {
			f := forBoth(t)
			if err := os.MkdirAll(f.workspace, 0o755); err != nil {
				t.Fatal(err)
			}
			own(t, agent, f.workspace)
			checkout, options := f.throughProxy(t, time.Time{})
			options.Frozen, options.Past = false, nil
			checkout.Branch = "spotlight/task-1"

			var asked atomic.Int32
			egress := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				asked.Add(1)
				w.WriteHeader(http.StatusBadGateway)
			}))
			t.Cleanup(egress.Close)
			for _, each := range []string{"HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy"} {
				t.Setenv(each, "")
			}
			upstream := &url.URL{Scheme: "http", Host: egress.Listener.Addr().String(), User: url.UserPassword("run", "made-up")}
			for _, each := range variables {
				t.Setenv(each, upstream.String())
			}
			relay, err := localproxy.OpenRelay(upstream, localproxy.Options{Listen: "127.0.0.1:0", Log: slog.New(slog.NewTextHandler(io.Discard, nil))})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = relay.Close() })

			output, err := preparedAs(context.Background(), agent, []protocol.Checkout{checkout}, options)
			if err != nil {
				t.Errorf("prepare: %v\n%s", err, output)
			}
			if strings.Contains(output, "trying again") || asked.Load() != 0 {
				t.Errorf("git went to egress %d times\n%s", asked.Load(), output)
			}
		})
	}
}
