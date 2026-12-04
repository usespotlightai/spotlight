package dial

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"strings"
	"testing"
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
