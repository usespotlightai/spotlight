package dial

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"strings"
	"testing"
	"time"
)

func listening(t *testing.T, address string) int {
	t.Helper()
	listener, err := net.Listen("tcp", net.JoinHostPort(address, "0"))
	if err != nil {
		t.Skipf("cannot listen on %s: %v", address, err)
	}
	t.Cleanup(func() { listener.Close() })

	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				got, _ := io.ReadAll(conn)
				_, _ = conn.Write(bytes.ToUpper(got))
				conn.Close()
			}()
		}
	}()

	return listener.Addr().(*net.TCPAddr).Port
}

func TestConnectsToAServerOnEitherLoopbackAndPipesBothWays(t *testing.T) {
	for _, address := range []string{"127.0.0.1", "::1"} {
		t.Run(address, func(t *testing.T) {
			port := listening(t, address)

			conn, err := Connect(context.Background(), port)
			if err != nil {
				t.Fatal(err)
			}
			var out bytes.Buffer
			if err := Pipe(conn, strings.NewReader("hello"), &out); err != nil {
				t.Fatal(err)
			}
			if out.String() != "HELLO" {
				t.Errorf("received %q", out.String())
			}
		})
	}
}

func TestSaysNothingListensOnAFreePort(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()

	if _, err := Connect(context.Background(), port); !errors.Is(err, ErrNothingListens) {
		t.Errorf("connected: %v", err)
	}
}

func TestReadsAPortBetween1And65535(t *testing.T) {
	for _, each := range []struct {
		text string
		want int
	}{
		{"1", 1}, {"5173", 5173}, {"65535", 65535}, {"0", 0}, {"65536", 0}, {"-1", 0}, {"http", 0},
	} {
		port, err := Port(each.text)
		if port != each.want || (err == nil) != (each.want != 0) {
			t.Errorf("Port(%q) = %d, %v", each.text, port, err)
		}
	}
}

type heldOpen struct{ released chan struct{} }

func (h heldOpen) Read([]byte) (int, error) {
	<-h.released
	return 0, io.EOF
}

func (heldOpen) Close() error { return nil }

func TestEndsWhenTheServerHangsUpWhileTheInputStaysOpen(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		_, _ = conn.Write([]byte("HTTP/1.0 200 OK\r\n\r\nbye"))
		conn.Close()
	}()

	conn, err := Connect(context.Background(), listener.Addr().(*net.TCPAddr).Port)
	if err != nil {
		t.Fatal(err)
	}
	in := heldOpen{released: make(chan struct{})}
	t.Cleanup(func() { close(in.released) })

	ended := make(chan error, 1)
	var out bytes.Buffer
	go func() { ended <- Pipe(conn, in, &out) }()

	select {
	case err := <-ended:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the pipe waited for its input after the server hung up")
	}
	if !strings.HasSuffix(out.String(), "bye") {
		t.Errorf("received %q", out.String())
	}
}
