package runner

import (
	"context"
	"fmt"
	"os"

	"usespotlight.ai/data-plane/runner/internal/dial"
)

func serveDial(args []string) error {
	if len(args) != 1 {
		return fmt.Errorf("usage: spotlight runner dial <port>")
	}
	port, err := dial.Port(args[0])
	if err != nil {
		return err
	}

	conn, err := dial.Connect(context.Background(), port)
	if err != nil {
		return err
	}

	return dial.Pipe(conn, os.Stdin, os.Stdout)
}
