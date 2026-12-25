package ssh

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"usespotlight.ai/data-plane/console"
	"usespotlight.ai/data-plane/protocol"
)

type fakeSpotlight struct {
	server     *httptest.Server
	connected  chan connectRequest
	asked      chan *http.Request
	connecting func(r *http.Request, w http.ResponseWriter)
	serve      func(r *http.Request, w http.ResponseWriter)
}

type connectRequest struct {
	header http.Header
	body   map[string]string
}

func leasing(_ *http.Request, w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(protocol.EditorConnection{SandboxID: "sandbox_1", Holder: "holder_1"})
}

func newFakeSpotlight(t *testing.T, serve func(r *http.Request, w http.ResponseWriter)) *fakeSpotlight {
	t.Helper()

	fake := &fakeSpotlight{
		connected:  make(chan connectRequest, 1),
		asked:      make(chan *http.Request, 1),
		connecting: leasing,
		serve:      serve,
	}
	fake.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == protocol.EditorConnectionsPath:
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			select {
			case fake.connected <- connectRequest{header: r.Header.Clone(), body: body}:
			default:
			}
			fake.connecting(r, w)
		case r.URL.Path == protocol.EditorConnectPath:
			select {
			case fake.asked <- r:
			default:
			}
			fake.serve(r, w)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(fake.server.Close)

	return fake
}

func refusing(status int) func(*http.Request, http.ResponseWriter) {
	return func(_ *http.Request, w http.ResponseWriter) {
		http.Error(w, "refused", status)
	}
}

func accepting(t *testing.T, then func(context.Context, *websocket.Conn)) func(*http.Request, http.ResponseWriter) {
	return func(r *http.Request, w http.ResponseWriter) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.CloseNow()
		then(r.Context(), conn)
	}
}

type proxyRun struct {
	cli      cli
	out      *lockedBuffer
	errs     *lockedBuffer
	loggedIn []string
}

type lockedBuffer struct {
	mu      sync.Mutex
	written bytes.Buffer
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.written.Write(p)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.written.String()
}

func (b *lockedBuffer) Len() int {
	return len(b.String())
}

func newProxy(t *testing.T, address string, signedIn bool, in io.Reader) *proxyRun {
	t.Helper()

	dir := t.TempDir()
	if signedIn {
		logins, _ := json.Marshal(map[string]any{"logins": map[string]any{address: map[string]string{"token": "session-token", "user": "me@example.com"}}})
		if err := os.WriteFile(filepath.Join(dir, "credentials.json"), logins, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	env := map[string]string{"SPOTLIGHT_CONFIG_DIR": dir, "SPOTLIGHT_URL": address}

	run := &proxyRun{out: &lockedBuffer{}, errs: &lockedBuffer{}}
	run.cli = cli{env: func(key string) string { return env[key] }, in: in, out: run.out, errs: run.errs, version: "test"}
	run.loggingIn(func(string) (string, error) { return "", errors.New("the code expired") })

	return run
}

func (r *proxyRun) loggingIn(answer func(address string) (string, error)) {
	r.cli.deviceLogin = func(_ context.Context, address string, out io.Writer) (string, error) {
		r.loggedIn = append(r.loggedIn, address)
		fmt.Fprintln(out, "Open this page to log in.")
		return answer(address)
	}
}

func closing(t *testing.T) func(*http.Request, http.ResponseWriter) {
	return accepting(t, func(_ context.Context, conn *websocket.Conn) {
		_ = conn.Close(websocket.StatusNormalClosure, "")
	})
}

func (r *proxyRun) proxy(t *testing.T, ctx context.Context, alias string) int {
	t.Helper()
	return r.cli.main(ctx, []string{"proxy", alias})
}

func within(t *testing.T) context.Context {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	return ctx
}

func TestProxyPipesBytesBothWaysWithTheLogin(t *testing.T) {
	fake := newFakeSpotlight(t, nil)
	fake.serve = accepting(t, func(ctx context.Context, conn *websocket.Conn) {
		if err := conn.Write(ctx, websocket.MessageBinary, []byte("SSH-2.0-sandbox\r\n")); err != nil {
			t.Error(err)
			return
		}
		for {
			kind, message, err := conn.Read(ctx)
			if err != nil {
				return
			}
			if kind != websocket.MessageBinary {
				t.Errorf("got a %v frame, want binary", kind)
			}
			_ = conn.Write(ctx, websocket.MessageBinary, append([]byte("echo:"), message...))
		}
	})

	in, typed := io.Pipe()
	run := newProxy(t, fake.server.URL, true, in)
	run.cli.waitHint = time.Second
	done := make(chan int, 1)
	go func() { done <- run.proxy(t, within(t), "task-abc.acme.spotlight") }()

	connected := <-fake.connected
	if got := connected.header.Get("Authorization"); got != "Bearer session-token" {
		t.Errorf("connect Authorization = %q", got)
	}
	if len(connected.body) != 2 || connected.body["task"] != "abc" || connected.body["workspace"] != "acme" {
		t.Errorf("connect body = %v", connected.body)
	}

	asked := <-fake.asked
	if got := asked.Header.Get("Authorization"); got != "Bearer session-token" {
		t.Errorf("Authorization = %q", got)
	}
	if got := asked.URL.RawQuery; got != "holder=holder_1&sandbox=sandbox_1" {
		t.Errorf("query = %q", got)
	}

	if _, err := typed.Write([]byte("SSH-2.0-OpenSSH\r\n")); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for !strings.Contains(run.out.String(), "echo:SSH-2.0-OpenSSH") && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	typed.Close()

	if code := <-done; code != 0 {
		t.Fatalf("exit %d: %s", code, run.errs.String())
	}
	if got := run.out.String(); got != "SSH-2.0-sandbox\r\necho:SSH-2.0-OpenSSH\r\n" {
		t.Errorf("stdout = %q", got)
	}
	if run.errs.Len() != 0 {
		t.Errorf("stderr = %q", run.errs.String())
	}
}

func TestProxyBlocksWhileTheSandboxStarts(t *testing.T) {
	ready := make(chan struct{})
	fake := newFakeSpotlight(t, nil)
	fake.serve = accepting(t, func(ctx context.Context, conn *websocket.Conn) {
		<-ready
		_ = conn.Write(ctx, websocket.MessageBinary, []byte("hello"))
		_ = conn.Close(websocket.StatusNormalClosure, "")
	})

	in, typed := io.Pipe()
	defer typed.Close()
	run := newProxy(t, fake.server.URL, true, in)
	run.cli.waitHint = 100 * time.Millisecond
	done := make(chan int, 1)
	go func() { done <- run.proxy(t, within(t), "chat-c1.acme.spotlight") }()

	select {
	case code := <-done:
		t.Fatalf("exited %d while the sandbox started", code)
	case <-time.After(300 * time.Millisecond):
	}
	close(ready)

	if code := <-done; code != 0 || run.out.String() != "hello" {
		t.Fatalf("exit %d, stdout %q, stderr %q", code, run.out.String(), run.errs.String())
	}
	if got := run.errs.String(); got != "Starting the sandbox. This can take some minutes.\n" {
		t.Errorf("stderr = %q, want one start hint", got)
	}
}

func TestProxyNamesEachRefusal(t *testing.T) {
	for status, want := range map[int]string{
		http.StatusBadRequest:         "did not find one task or chat in task-abc.acme.spotlight",
		http.StatusForbidden:          "refused the connection: refused",
		http.StatusNotFound:           "there is no task abc in workspace acme that you may open",
		http.StatusServiceUnavailable: "the sandbox could not be opened",
		http.StatusTeapot:             "answered 418: refused",
	} {
		fake := newFakeSpotlight(t, refusing(http.StatusTeapot))
		fake.connecting = refusing(status)
		run := newProxy(t, fake.server.URL, true, strings.NewReader(""))

		code := run.proxy(t, within(t), "task-abc.acme.spotlight")

		lines := strings.Split(strings.TrimSpace(run.errs.String()), "\n")
		if code != 1 || len(lines) != 1 || !strings.Contains(lines[0], want) || !strings.HasPrefix(lines[0], "spotlight ssh proxy: Sorry, ") {
			t.Errorf("%d: exit %d, stderr %q; want one line with %q", status, code, run.errs.String(), want)
		}
		select {
		case <-fake.asked:
			t.Errorf("%d: the proxy opened a socket without an editor lease", status)
		default:
		}
	}
}

func TestProxyNamesAnEditorLeaseThatEndedBeforeTheSocket(t *testing.T) {
	for _, status := range []int{http.StatusNotFound, http.StatusConflict} {
		fake := newFakeSpotlight(t, refusing(status))
		run := newProxy(t, fake.server.URL, true, strings.NewReader(""))

		code := run.proxy(t, within(t), "task-abc.acme.spotlight")

		want := "spotlight ssh proxy: Sorry, the editor lease ended before the connection opened. Please try again\n"
		if code != 1 || run.errs.String() != want {
			t.Errorf("%d: exit %d, stderr %q; want %q", status, code, run.errs.String(), want)
		}
	}
}

func TestProxyNamesNoSandboxOrLeaseWhenTheSocketFails(t *testing.T) {
	fake := newFakeSpotlight(t, func(*http.Request, http.ResponseWriter) { panic(http.ErrAbortHandler) })
	run := newProxy(t, fake.server.URL, true, strings.NewReader(""))

	code := run.proxy(t, within(t), "task-abc.acme.spotlight")

	want := "spotlight ssh proxy: Sorry, Spotlight at " + fake.server.URL + " cannot be reached: EOF\n"
	if code != 1 || run.errs.String() != want {
		t.Errorf("exit %d, stderr %q; want %q", code, run.errs.String(), want)
	}
	if query := (<-fake.asked).URL.Query(); query.Get("sandbox") != "sandbox_1" || query.Get("holder") != "holder_1" {
		t.Errorf("asked with %v", query)
	}
}

func TestProxyLogsInBeforeItConnectsWithNoLogin(t *testing.T) {
	fake := newFakeSpotlight(t, nil)
	fake.serve = closing(t)
	in, typed := io.Pipe()
	defer typed.Close()
	run := newProxy(t, fake.server.URL, false, in)
	run.loggingIn(func(string) (string, error) { return "new-token", nil })

	code := run.proxy(t, within(t), "task-abc.acme.spotlight")

	want := "There is no login for " + fake.server.URL + ".\nOpen this page to log in.\n"
	if code != 0 || run.errs.String() != want {
		t.Errorf("exit %d, stderr %q; want %q", code, run.errs.String(), want)
	}
	if len(run.loggedIn) != 1 || run.loggedIn[0] != fake.server.URL {
		t.Errorf("logged in to %v", run.loggedIn)
	}
	if got := (<-fake.connected).header.Get("Authorization"); got != "Bearer new-token" {
		t.Errorf("connect Authorization = %q", got)
	}
}

func TestProxyStopsWhenTheLoginDoesNotFinish(t *testing.T) {
	fake := newFakeSpotlight(t, refusing(http.StatusTeapot))
	run := newProxy(t, fake.server.URL, false, strings.NewReader(""))

	code := run.proxy(t, within(t), "task-abc.acme.spotlight")

	want := "There is no login for " + fake.server.URL + ".\nOpen this page to log in.\n" +
		"spotlight ssh proxy: Sorry, the login to " + fake.server.URL + " did not finish: the code expired. Run: spotlight login --url " + fake.server.URL + "\n"
	if code != 1 || run.errs.String() != want {
		t.Errorf("exit %d, stderr %q; want %q", code, run.errs.String(), want)
	}
	select {
	case <-fake.connected:
		t.Error("the proxy connected without a login")
	case <-fake.asked:
		t.Error("the proxy connected without a login")
	default:
	}
}

func TestProxyLogsInAgainWhenTheLoginExpired(t *testing.T) {
	fake := newFakeSpotlight(t, nil)
	fake.serve = closing(t)
	fake.connecting = func(r *http.Request, w http.ResponseWriter) {
		if r.Header.Get("Authorization") != "Bearer new-token" {
			http.Error(w, "expired", http.StatusUnauthorized)
			return
		}
		leasing(r, w)
	}
	in, typed := io.Pipe()
	defer typed.Close()
	run := newProxy(t, fake.server.URL, true, in)
	run.loggingIn(func(string) (string, error) { return "new-token", nil })

	code := run.proxy(t, within(t), "task-abc.acme.spotlight")

	want := "Your login for " + fake.server.URL + " expired.\nOpen this page to log in.\n"
	if code != 0 || run.errs.String() != want {
		t.Errorf("exit %d, stderr %q; want %q", code, run.errs.String(), want)
	}
	if got := (<-fake.asked).Header.Get("Authorization"); got != "Bearer new-token" {
		t.Errorf("socket Authorization = %q", got)
	}
}

func TestProxyLogsInOnceWhenTheNewLoginIsRefused(t *testing.T) {
	fake := newFakeSpotlight(t, refusing(http.StatusTeapot))
	fake.connecting = refusing(http.StatusUnauthorized)
	run := newProxy(t, fake.server.URL, true, strings.NewReader(""))
	run.loggingIn(func(string) (string, error) { return "new-token", nil })

	code := run.proxy(t, within(t), "task-abc.acme.spotlight")

	if len(run.loggedIn) != 1 {
		t.Errorf("logged in %d times, want once", len(run.loggedIn))
	}
	if code != 1 || !strings.HasSuffix(run.errs.String(), "spotlight ssh proxy: Sorry, Spotlight at "+fake.server.URL+" refused the new login. Please try again\n") {
		t.Errorf("exit %d, stderr %q", code, run.errs.String())
	}
}

func TestProxyLogsInOnceWhenSpotlightRefusesTheFirstLogin(t *testing.T) {
	fake := newFakeSpotlight(t, refusing(http.StatusTeapot))
	fake.connecting = refusing(http.StatusUnauthorized)
	run := newProxy(t, fake.server.URL, false, strings.NewReader(""))
	run.loggingIn(func(string) (string, error) { return "new-token", nil })

	code := run.proxy(t, within(t), "task-abc.acme.spotlight")

	if len(run.loggedIn) != 1 {
		t.Errorf("logged in %d times, want once", len(run.loggedIn))
	}
	if code != 1 || !strings.HasSuffix(run.errs.String(), "spotlight ssh proxy: Sorry, Spotlight at "+fake.server.URL+" refused the new login. Please try again\n") {
		t.Errorf("exit %d, stderr %q", code, run.errs.String())
	}
}

func TestProxyNamesEachCloseCode(t *testing.T) {
	for code, want := range map[websocket.StatusCode]string{
		protocol.EditorSignedOut:       "ended. Run: ",
		protocol.EditorAccessRefused:   "Sorry, you do not have access to this sandbox now",
		protocol.EditorAccessUnchecked: "Sorry, Spotlight could not check your access",
		protocol.EditorStartTimedOut:   "Sorry, the sandbox did not start in 10 minutes",
		protocol.EditorSandboxStopped:  "The sandbox stopped. Connect again to start it",
		protocol.EditorHostOffline:     "Sorry, the host of the sandbox is not connected",
		websocket.StatusInternalError:  "Sorry, the connection to the sandbox failed",
		websocket.StatusGoingAway:      "restarted. Connect again",
	} {
		fake := newFakeSpotlight(t, nil)
		fake.serve = accepting(t, func(_ context.Context, conn *websocket.Conn) {
			_ = conn.Close(code, "closed")
		})
		in, typed := io.Pipe()
		run := newProxy(t, fake.server.URL, true, in)

		exit := run.proxy(t, within(t), "task-abc.acme.spotlight")
		typed.Close()

		lines := strings.Split(strings.TrimSpace(run.errs.String()), "\n")
		if exit != 1 || len(lines) != 1 || !strings.Contains(lines[0], want) {
			t.Errorf("%d: exit %d, stderr %q; want one line with %q", code, exit, run.errs.String(), want)
		}
	}
}

func TestProxyEndsQuietlyOnANormalClose(t *testing.T) {
	fake := newFakeSpotlight(t, nil)
	fake.serve = accepting(t, func(_ context.Context, conn *websocket.Conn) {
		_ = conn.Close(websocket.StatusNormalClosure, "The sandbox closed the connection.")
	})
	in, typed := io.Pipe()
	defer typed.Close()
	run := newProxy(t, fake.server.URL, true, in)

	if code := run.proxy(t, within(t), "task-abc.acme.spotlight"); code != 0 || run.errs.Len() != 0 {
		t.Errorf("exit %d, stderr %q", code, run.errs.String())
	}
}

func TestProxyStopsOnASignal(t *testing.T) {
	fake := newFakeSpotlight(t, nil)
	fake.serve = accepting(t, func(ctx context.Context, _ *websocket.Conn) {
		<-ctx.Done()
	})
	in, typed := io.Pipe()
	defer typed.Close()
	run := newProxy(t, fake.server.URL, true, in)

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan int, 1)
	go func() { done <- run.proxy(t, ctx, "task-abc.acme.spotlight") }()
	<-fake.asked
	time.Sleep(100 * time.Millisecond)
	cancel()

	if code := <-done; code != console.StoppedExit {
		t.Errorf("exit %d, stderr %q", code, run.errs.String())
	}
}
