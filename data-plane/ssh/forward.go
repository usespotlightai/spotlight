package ssh

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"usespotlight.ai/data-plane/credentials"
	"usespotlight.ai/data-plane/protocol"
)

var regrantEvery = 3 * time.Second

func (c cli) forward(ctx context.Context, args []string) error {
	localPort := 0
	address, positional, err := c.parse(forwardHelp, args, func(set *flag.FlagSet) {
		set.IntVar(&localPort, "local-port", 0, "")
	})
	if err != nil {
		return err
	}
	if len(positional) != 2 || localPort < 0 || localPort > protocol.MaxPort {
		return fmt.Errorf("%s", forwardHelp.Synopsis())
	}
	task := positional[0]
	port, err := strconv.Atoi(positional[1])
	if err != nil || port < 1 || port > protocol.MaxPort {
		return fmt.Errorf("%q is not a port between 1 and %d", positional[1], protocol.MaxPort)
	}

	token, err := credentials.Stored(c.env, address)
	if err != nil {
		return err
	}
	stored := token != ""
	if !stored {
		fmt.Fprintf(c.errs, "There is no login for %s.\n", address)
		if token, err = c.startLogin(ctx, address); err != nil {
			return err
		}
	}

	f := &forwarder{cli: c, address: address, task: task, port: port, token: token}
	err = f.grant(ctx)
	if lapsed := (expiredLogin{}); errors.As(err, &lapsed) && stored {
		fmt.Fprintf(c.errs, "Your login for %s expired.\n", address)
		if f.token, err = c.startLogin(ctx, address); err != nil {
			return err
		}
		err = f.grant(ctx)
	}
	if lapsed := (expiredLogin{}); errors.As(err, &lapsed) {
		return fmt.Errorf("Sorry, Spotlight at %s refused the new login. Please try again", address)
	}
	if err != nil {
		return err
	}

	listener, err := listen(localPort, port)
	if err != nil {
		return err
	}
	local := listener.Addr().(*net.TCPAddr).Port
	fmt.Fprintf(c.out, "Forwarding http://localhost:%d to port %d of task %s. Press Ctrl+C to stop.\n", local, port, task)

	return f.serve(ctx, listener)
}

func listen(asked, port int) (net.Listener, error) {
	if asked != 0 {
		listener, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(asked)))
		if err != nil {
			return nil, fmt.Errorf("Sorry, port %d of this computer is not free: %w", asked, err)
		}
		return listener, nil
	}

	if listener, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port))); err == nil {
		return listener, nil
	}
	return net.Listen("tcp", "127.0.0.1:0")
}

type forwarder struct {
	cli     cli
	address string
	task    string
	port    int
	token   string

	mu        sync.Mutex
	current   protocol.ServerForward
	grantedAt time.Time
	told      string
}

func (f *forwarder) header() http.Header {
	header := http.Header{}
	header.Set("Authorization", "Bearer "+f.token)
	header.Set(clientHeader, "cli/"+f.cli.version)
	return header
}

func (f *forwarder) grant(ctx context.Context) error {
	target, err := url.Parse(f.address)
	if err != nil {
		return err
	}
	body, err := json.Marshal(protocol.ServerForwardRequest{Task: f.task, Port: f.port})
	if err != nil {
		return err
	}

	request, err := http.NewRequestWithContext(ctx, http.MethodPost, target.JoinPath(protocol.ServerForwardsPath).String(), bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.Header = f.header()
	request.Header.Set("Content-Type", "application/json")

	response, err := http.DefaultClient.Do(request)
	if err != nil {
		if ctx.Err() != nil {
			return errStopped
		}
		return unreachable(f.address, err)
	}
	defer response.Body.Close()

	switch response.StatusCode {
	case http.StatusCreated:
	case http.StatusUnauthorized:
		return expiredLogin{address: f.address}
	case http.StatusNotFound:
		return fmt.Errorf("Sorry, there is no task %s that you may forward from, or no server of its sandbox listens on port %d", f.task, f.port)
	case http.StatusBadRequest, http.StatusForbidden:
		return fmt.Errorf("Sorry, Spotlight at %s refused the forward: %s", f.address, said(response))
	default:
		return fmt.Errorf("Sorry, Spotlight at %s answered %d: %s", f.address, response.StatusCode, said(response))
	}

	var granted protocol.ServerForward
	if err := json.NewDecoder(response.Body).Decode(&granted); err != nil || granted.SandboxID == "" || granted.Holder == "" {
		return fmt.Errorf("Sorry, Spotlight at %s answered without a forward lease", f.address)
	}

	f.mu.Lock()
	f.current, f.grantedAt = granted, time.Now()
	f.mu.Unlock()
	return nil
}

func (f *forwarder) lease() protocol.ServerForward {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.current
}

func (f *forwarder) regrant(ctx context.Context, refused protocol.ServerForward) error {
	f.mu.Lock()
	fresh := f.current.Holder != refused.Holder || time.Since(f.grantedAt) < regrantEvery
	f.mu.Unlock()
	if fresh {
		return nil
	}
	return f.grant(ctx)
}

func (f *forwarder) serve(ctx context.Context, listener net.Listener) error {
	var connections sync.WaitGroup
	defer connections.Wait()

	go func() {
		<-ctx.Done()
		_ = listener.Close()
	}()

	for {
		local, err := listener.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return errStopped
			}
			return fmt.Errorf("Sorry, this computer stopped taking connections: %w", err)
		}
		connections.Go(func() { f.carry(ctx, local) })
	}
}

func (f *forwarder) carry(ctx context.Context, local net.Conn) {
	defer local.Close()

	conn, err := f.dial(ctx)
	if err != nil {
		if ctx.Err() == nil {
			f.tell(f.unopened(err))
		}
		return
	}
	defer conn.CloseNow()

	carrying, stop := context.WithCancel(ctx)
	defer stop()
	remote := websocket.NetConn(carrying, conn, websocket.MessageBinary)

	var done sync.WaitGroup
	done.Go(func() {
		_, _ = io.Copy(remote, local)
		stop()
	})
	done.Go(func() {
		_, err := io.Copy(&firstBytes{to: local, arrived: f.works}, remote)
		if websocket.CloseStatus(err) != -1 {
			f.tell(f.ended(err))
		}
		stop()
	})
	<-carrying.Done()
	_ = local.Close()
	_ = remote.Close()
	done.Wait()
}

// A page opens many connections, which all end for the same reason: it is said once, until one works again.
func (f *forwarder) tell(why error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if text := why.Error(); text != f.told {
		f.told = text
		fmt.Fprintln(f.cli.errs, text)
	}
}

// A connection works once the server sends something: one that only opens can still fail for the same reason as the last.
type firstBytes struct {
	to      io.Writer
	arrived func()
}

func (w *firstBytes) Write(p []byte) (int, error) {
	if w.arrived != nil {
		w.arrived()
		w.arrived = nil
	}
	return w.to.Write(p)
}

func (f *forwarder) works() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.told = ""
}

func (f *forwarder) ended(err error) error {
	switch websocket.CloseStatus(err) {
	case protocol.EditorSignedOut:
		return f.signedOut()
	case protocol.EditorSandboxStopped:
		return errors.New("The forward ended, or the sandbox stopped")
	default:
		return closed(f.address, err)
	}
}

func (f *forwarder) unopened(err error) error {
	if lapsed := (expiredLogin{}); errors.As(err, &lapsed) {
		return f.signedOut()
	}
	if known := (notOpened{}); errors.As(err, &known) {
		return known
	}
	return fmt.Errorf("A connection to port %d failed: %w", f.port, err)
}

func (f *forwarder) signedOut() error {
	return fmt.Errorf("Your login for %s ended. Sign in again, and then start the forward again. Run: %s", f.address, loginCommand(f.address))
}

// Why Spotlight did not open a connection, in the words for a person.
type notOpened struct {
	why string
}

func (n notOpened) Error() string {
	return n.why
}

func (f *forwarder) dial(ctx context.Context) (*websocket.Conn, error) {
	lease := f.lease()
	conn, response, err := f.open(ctx, lease)
	if err == nil {
		return conn, nil
	}
	if response == nil || response.StatusCode != http.StatusNotFound {
		return nil, f.dialRefused(response, err)
	}

	if err := f.regrant(ctx, lease); err != nil {
		return nil, err
	}
	conn, response, err = f.open(ctx, f.lease())
	if err != nil {
		return nil, f.dialRefused(response, err)
	}
	return conn, nil
}

func (f *forwarder) dialRefused(response *http.Response, err error) error {
	if response == nil {
		return unreachable(f.address, err)
	}

	switch response.StatusCode {
	case http.StatusUnauthorized:
		return expiredLogin{address: f.address}
	case http.StatusForbidden:
		return notOpened{why: noAccessNow}
	case http.StatusServiceUnavailable:
		return notOpened{why: strings.TrimSuffix(said(response), ".")}
	default:
		return err
	}
}

func (f *forwarder) open(ctx context.Context, lease protocol.ServerForward) (*websocket.Conn, *http.Response, error) {
	target, err := forwardURL(f.address, lease)
	if err != nil {
		return nil, nil, err
	}

	dialing, cancel := context.WithTimeout(ctx, dialWait)
	defer cancel()
	conn, response, err := websocket.Dial(dialing, target, &websocket.DialOptions{HTTPHeader: f.header()})
	if err != nil {
		return nil, response, err
	}
	conn.SetReadLimit(readLimit)
	return conn, nil, nil
}

func forwardURL(address string, lease protocol.ServerForward) (string, error) {
	target, err := url.Parse(address)
	if err != nil {
		return "", err
	}

	switch target.Scheme {
	case "https":
		target.Scheme = "wss"
	case "http":
		target.Scheme = "ws"
	}

	target = target.JoinPath(protocol.ForwardPath)
	query := url.Values{}
	query.Set("sandbox", lease.SandboxID)
	query.Set("holder", lease.Holder)
	query.Set("port", strconv.Itoa(lease.Port))
	target.RawQuery = query.Encode()

	return target.String(), nil
}
