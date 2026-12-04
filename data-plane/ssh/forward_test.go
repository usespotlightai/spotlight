package ssh

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"usespotlight.ai/data-plane/protocol"
)

type fakeForwards struct {
	server  *httptest.Server
	grants  atomic.Int32
	refuse  atomic.Int32
	granted chan protocol.ServerForwardRequest
	dialed  chan *http.Request
}

func newFakeForwards(t *testing.T) *fakeForwards {
	t.Helper()

	fake := &fakeForwards{granted: make(chan protocol.ServerForwardRequest, 4), dialed: make(chan *http.Request, 4)}
	fake.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == protocol.ServerForwardsPath:
			if r.Header.Get("Authorization") != "Bearer session-token" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			var asked protocol.ServerForwardRequest
			_ = json.NewDecoder(r.Body).Decode(&asked)
			fake.granted <- asked
			if asked.Port != 5173 {
				http.Error(w, "no server", http.StatusNotFound)
				return
			}
			n := fake.grants.Add(1)
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(protocol.ServerForward{SandboxID: "sandbox_1", Holder: fmt.Sprintf("holder_%d", n), Port: asked.Port})
		case r.URL.Path == protocol.ForwardPath:
			fake.dialed <- r
			if fake.refuse.Add(-1) >= 0 {
				http.Error(w, "lease expired", http.StatusNotFound)
				return
			}
			conn, err := websocket.Accept(w, r, nil)
			if err != nil {
				return
			}
			defer conn.CloseNow()
			for {
				kind, message, err := conn.Read(r.Context())
				if err != nil {
					return
				}
				_ = conn.Write(r.Context(), kind, []byte(strings.ToUpper(string(message))))
			}
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(fake.server.Close)

	return fake
}

func forwarding(t *testing.T, fake *fakeForwards, args ...string) (*proxyRun, context.CancelFunc, chan int) {
	t.Helper()

	run := newProxy(t, fake.server.URL, true, strings.NewReader(""))
	ctx, cancel := context.WithCancel(within(t))
	done := make(chan int, 1)
	go func() { done <- run.cli.exit(forwardHelp.Path, run.cli.forward(ctx, args)) }()
	t.Cleanup(cancel)

	return run, cancel, done
}

func localPortIn(t *testing.T, run *proxyRun) string {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if printed := run.out.String(); strings.Contains(printed, "Forwarding http://localhost:") {
			rest := strings.TrimPrefix(printed, "Forwarding http://localhost:")
			return rest[:strings.Index(rest, " ")]
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("printed %q", run.out.String())
	return ""
}

func roundTrip(t *testing.T, port, text string) string {
	t.Helper()
	conn, err := net.DialTimeout("tcp", "127.0.0.1:"+port, 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	if _, err := io.WriteString(conn, text+"\n"); err != nil {
		t.Fatal(err)
	}
	line, err := bufio.NewReader(conn).ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(line)
}

func freePort(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	_, port, _ := net.SplitHostPort(listener.Addr().String())
	return port
}

func TestForwardCarriesEachLocalConnectionOverItsOwnSocket(t *testing.T) {
	fake := newFakeForwards(t)
	local := freePort(t)
	run, cancel, done := forwarding(t, fake, "--local-port", local, "task_1", "5173")

	if asked := <-fake.granted; asked.Task != "task_1" || asked.Port != 5173 {
		t.Errorf("granted %+v", asked)
	}
	if got := localPortIn(t, run); got != local {
		t.Errorf("listens on %s, want %s", got, local)
	}
	if !strings.Contains(run.out.String(), "to port 5173 of task task_1. Press Ctrl+C to stop.") {
		t.Errorf("printed %q", run.out.String())
	}

	for _, text := range []string{"first", "second"} {
		if got := roundTrip(t, local, text); got != strings.ToUpper(text) {
			t.Errorf("received %q", got)
		}
		dialed := <-fake.dialed
		query := dialed.URL.Query()
		if query.Get("sandbox") != "sandbox_1" || query.Get("holder") != "holder_1" || query.Get("port") != "5173" || dialed.Header.Get("Authorization") != "Bearer session-token" {
			t.Errorf("dialed %s with %v", dialed.URL, dialed.Header)
		}
	}

	cancel()
	if code := <-done; code != 130 {
		t.Errorf("exit %d", code)
	}
}

func TestForwardGrantsAgainWhenTheLeaseExpired(t *testing.T) {
	every := regrantEvery
	regrantEvery = 0
	t.Cleanup(func() { regrantEvery = every })

	fake := newFakeForwards(t)
	fake.refuse.Store(1)
	run, _, _ := forwarding(t, fake, "--local-port", freePort(t), "task_1", "5173")
	<-fake.granted
	local := localPortIn(t, run)

	if got := roundTrip(t, local, "again"); got != "AGAIN" {
		t.Errorf("received %q", got)
	}
	if fake.grants.Load() != 2 {
		t.Errorf("granted %d times", fake.grants.Load())
	}
	<-fake.dialed
	if retried := <-fake.dialed; retried.URL.Query().Get("holder") != "holder_2" {
		t.Errorf("retried with %s", retried.URL)
	}
}

func TestForwardStopsWhenNoServerListensOnThePort(t *testing.T) {
	fake := newFakeForwards(t)
	run, _, done := forwarding(t, fake, "task_1", "8080")

	if code := <-done; code != 1 {
		t.Errorf("exit %d", code)
	}
	if !strings.Contains(run.errs.String(), "no server of its sandbox listens on port 8080") {
		t.Errorf("said %q", run.errs.String())
	}
}

func TestForwardTakesAFreePortWhenItsOwnIsTaken(t *testing.T) {
	taken, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer taken.Close()
	_, port, _ := net.SplitHostPort(taken.Addr().String())

	listener, err := listen(0, mustAtoi(t, port))
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	if got := listener.Addr().(*net.TCPAddr).Port; fmt.Sprint(got) == port || got == 0 {
		t.Errorf("listens on %d", got)
	}

	if _, err := listen(mustAtoi(t, port), 5173); err == nil {
		t.Error("listened on a taken --local-port")
	}
}

func mustAtoi(t *testing.T, text string) int {
	t.Helper()
	var n int
	if _, err := fmt.Sscan(text, &n); err != nil {
		t.Fatal(err)
	}
	return n
}
