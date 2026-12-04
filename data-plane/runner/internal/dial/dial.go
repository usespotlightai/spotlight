package dial

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"sync"
	"time"
)

const connectWait = 5 * time.Second

var loopbacks = []string{"127.0.0.1", "::1"}

var ErrNothingListens = errors.New("nothing listens on the port")

func Port(text string) (int, error) {
	port, err := strconv.Atoi(text)
	if err != nil || port < 1 || port > 65535 {
		return 0, fmt.Errorf("%q is not a port between 1 and 65535", text)
	}
	return port, nil
}

func Connect(ctx context.Context, port int) (net.Conn, error) {
	var dialer net.Dialer
	for _, address := range loopbacks {
		connecting, cancel := context.WithTimeout(ctx, connectWait)
		conn, err := dialer.DialContext(connecting, "tcp", net.JoinHostPort(address, strconv.Itoa(port)))
		cancel()
		if err == nil {
			return conn, nil
		}
	}
	return nil, fmt.Errorf("%w: %d", ErrNothingListens, port)
}

type halfCloser interface {
	CloseWrite() error
}

func Pipe(conn net.Conn, in io.Reader, out io.Writer) error {
	var done sync.WaitGroup
	var received error

	done.Go(func() {
		_, _ = io.Copy(conn, in)
		if closer, ok := conn.(halfCloser); ok {
			_ = closer.CloseWrite()
			return
		}
		_ = conn.Close()
	})

	_, received = io.Copy(out, conn)
	_ = conn.Close()
	if closer, ok := out.(io.Closer); ok {
		_ = closer.Close()
	}
	if closer, ok := in.(io.Closer); ok {
		_ = closer.Close()
	}
	done.Wait()

	if errors.Is(received, net.ErrClosed) {
		return nil
	}
	return received
}
