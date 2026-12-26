package ssh

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/coder/websocket"

	"usespotlight.ai/data-plane/credentials"
	"usespotlight.ai/data-plane/protocol"
)

const (
	connectPath     = protocol.EditorConnectPath
	connectionsPath = protocol.EditorConnectionsPath
	clientHeader    = "Spotlight-Client"
	dialWait        = time.Minute
	closeWait       = 5 * time.Second
	readLimit       = 16 << 20
	chunk           = 32 << 10
)

const noAccessNow = "Sorry, you do not have access to this sandbox now"

func (c cli) proxy(ctx context.Context, args []string) error {
	address, positional, err := c.parse(proxyHelp, args, nil)
	if err != nil {
		return err
	}
	if len(positional) != 1 {
		return fmt.Errorf("%s", proxyHelp.Synopsis())
	}

	alias, err := ParseAlias(positional[0])
	if err != nil {
		return err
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

	conn, err := c.open(ctx, address, alias, token)
	if lapsed := (expiredLogin{}); errors.As(err, &lapsed) && stored {
		fmt.Fprintf(c.errs, "Your login for %s expired.\n", address)
		if token, err = c.startLogin(ctx, address); err != nil {
			return err
		}
		conn, err = c.open(ctx, address, alias, token)
	}
	if lapsed := (expiredLogin{}); errors.As(err, &lapsed) {
		return fmt.Errorf("Sorry, Spotlight at %s refused the new login. Please try again", address)
	}
	if err != nil {
		return err
	}
	defer conn.CloseNow()
	conn.SetReadLimit(readLimit)

	return c.pipe(ctx, conn, address)
}

func (c cli) startLogin(ctx context.Context, address string) (string, error) {
	token, err := c.deviceLogin(ctx, address, c.errs)
	if err != nil {
		if ctx.Err() != nil {
			return "", errStopped
		}
		return "", fmt.Errorf("Sorry, the login to %s did not finish: %w. Run: %s", address, err, loginCommand(address))
	}

	return token, nil
}

func (c cli) open(ctx context.Context, address string, alias Alias, token string) (*websocket.Conn, error) {
	header := http.Header{}
	header.Set("Authorization", "Bearer "+token)
	header.Set(clientHeader, "cli/"+c.version)

	dialing, cancel := context.WithTimeout(ctx, dialWait)
	defer cancel()

	connection, err := connect(dialing, address, alias, header)
	if err != nil {
		if ctx.Err() != nil {
			return nil, errStopped
		}
		return nil, err
	}

	target, err := socketURL(address, connection)
	if err != nil {
		return nil, err
	}

	conn, response, err := websocket.Dial(dialing, target, &websocket.DialOptions{HTTPHeader: header})
	if err != nil {
		if ctx.Err() != nil {
			return nil, errStopped
		}
		return nil, socketRefused(address, alias, response, err)
	}

	return conn, nil
}

func connect(ctx context.Context, address string, alias Alias, header http.Header) (protocol.EditorConnection, error) {
	target, err := connectionsURL(address)
	if err != nil {
		return protocol.EditorConnection{}, err
	}

	body, err := json.Marshal(alias.connection())
	if err != nil {
		return protocol.EditorConnection{}, err
	}

	request, err := http.NewRequestWithContext(ctx, http.MethodPost, target, bytes.NewReader(body))
	if err != nil {
		return protocol.EditorConnection{}, err
	}
	request.Header = header.Clone()
	request.Header.Set("Content-Type", "application/json")

	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return protocol.EditorConnection{}, refused(address, alias, nil, err)
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusCreated {
		return protocol.EditorConnection{}, refused(address, alias, response, nil)
	}

	var connection protocol.EditorConnection
	if err := json.NewDecoder(response.Body).Decode(&connection); err != nil || connection.SandboxID == "" || connection.Holder == "" {
		return protocol.EditorConnection{}, fmt.Errorf("Sorry, Spotlight at %s answered without an editor lease", address)
	}

	return connection, nil
}

func (c cli) pipe(ctx context.Context, conn *websocket.Conn, address string) error {
	piping, stop := context.WithCancel(ctx)
	defer stop()

	sent := make(chan error, 1)
	go func() {
		buffer := make([]byte, chunk)
		for {
			n, err := c.in.Read(buffer)
			if n > 0 {
				if err := conn.Write(piping, websocket.MessageBinary, buffer[:n]); err != nil {
					sent <- err
					return
				}
			}
			if err != nil {
				sent <- err
				return
			}
		}
	}()

	received := make(chan error, 1)
	answered := make(chan struct{})
	go func() {
		first := true
		for {
			_, reader, err := conn.Reader(piping)
			if err != nil {
				received <- err
				return
			}
			if first {
				close(answered)
				first = false
			}
			if _, err := io.Copy(c.out, reader); err != nil {
				received <- nil
				return
			}
		}
	}()

	var hint <-chan time.Time
	if c.waitHint > 0 {
		timer := time.NewTimer(c.waitHint)
		defer timer.Stop()
		hint = timer.C
	}

	for {
		select {
		case <-hint:
			fmt.Fprintln(c.errs, "Starting the sandbox. This can take some minutes.")
			hint = nil
		case <-answered:
			hint, answered = nil, nil
		case err := <-received:
			if ctx.Err() != nil {
				return errStopped
			}
			return closed(address, err)
		case err := <-sent:
			if errors.Is(err, io.EOF) {
				_ = conn.Close(websocket.StatusNormalClosure, "")
				return nil
			}
			select {
			case err := <-received:
				return closed(address, err)
			case <-time.After(closeWait):
				return fmt.Errorf("Sorry, the connection to Spotlight at %s broke: %w", address, err)
			}
		case <-ctx.Done():
			return errStopped
		}
	}
}

type expiredLogin struct {
	address string
}

func (e expiredLogin) Error() string {
	return fmt.Sprintf("Sorry, your login for %s expired. Run: %s", e.address, loginCommand(e.address))
}

// The library names the whole address it asked for, and people send this text to others: the sandbox and the lease in its query must not go with it.
func unreachable(address string, err error) error {
	if failed := (*url.Error)(nil); errors.As(err, &failed) {
		err = failed.Err
	}
	return fmt.Errorf("Sorry, Spotlight at %s cannot be reached: %w", address, err)
}

func refused(address string, alias Alias, response *http.Response, err error) error {
	if response == nil {
		return unreachable(address, err)
	}

	switch response.StatusCode {
	case http.StatusBadRequest:
		return fmt.Errorf("Sorry, Spotlight at %s did not find one task or chat in %s", address, alias)
	case http.StatusUnauthorized:
		return expiredLogin{address: address}
	case http.StatusForbidden:
		return fmt.Errorf("Sorry, Spotlight at %s refused the connection: %s", address, said(response))
	case http.StatusNotFound:
		return fmt.Errorf("Sorry, there is no %s %s in workspace %s that you may open", alias.Kind, alias.ID, alias.Workspace)
	case http.StatusServiceUnavailable:
		return errors.New("Sorry, the sandbox could not be opened. Please try again")
	default:
		return fmt.Errorf("Sorry, Spotlight at %s answered %d: %s", address, response.StatusCode, said(response))
	}
}

func socketRefused(address string, alias Alias, response *http.Response, err error) error {
	if response != nil && (response.StatusCode == http.StatusNotFound || response.StatusCode == http.StatusConflict) {
		return errors.New("Sorry, the editor lease ended before the connection opened. Please try again")
	}

	return refused(address, alias, response, err)
}

func said(response *http.Response) string {
	if response.Body == nil {
		return http.StatusText(response.StatusCode)
	}

	body, _ := io.ReadAll(response.Body)
	if text := strings.TrimSpace(string(body)); text != "" {
		return text
	}

	return http.StatusText(response.StatusCode)
}

func closed(address string, err error) error {
	if err == nil {
		return nil
	}

	switch websocket.CloseStatus(err) {
	case websocket.StatusNormalClosure:
		return nil
	case protocol.EditorSignedOut:
		return fmt.Errorf("Your login for %s ended. Run: %s", address, loginCommand(address))
	case protocol.EditorAccessRefused:
		return errors.New(noAccessNow)
	case protocol.EditorAccessUnchecked:
		return errors.New("Sorry, Spotlight could not check your access. Please try again")
	case protocol.EditorStartTimedOut:
		return errors.New("Sorry, the sandbox did not start in 10 minutes. Please try again")
	case protocol.EditorSandboxStopped:
		return errors.New("The sandbox stopped. Connect again to start it")
	case protocol.EditorHostOffline:
		return errors.New("Sorry, the host of the sandbox is not connected to Spotlight. Please try again")
	case websocket.StatusGoingAway:
		return fmt.Errorf("Spotlight at %s restarted. Connect again", address)
	case websocket.StatusInternalError:
		return errors.New("Sorry, the connection to the sandbox failed. Please try again")
	case -1:
		return fmt.Errorf("Sorry, the connection to Spotlight at %s broke: %w", address, err)
	default:
		return fmt.Errorf("Sorry, Spotlight at %s closed the connection: %w", address, err)
	}
}
