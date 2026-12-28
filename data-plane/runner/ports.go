package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/netip"
	"os"
	"os/exec"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/localproxy"
	"usespotlight.ai/data-plane/runner/internal/ports"
)

const asAgentTimeout = 10 * time.Second

func agentScanner() ports.Scanner {
	return ports.Scanner{
		Root:     "/proc",
		UID:      uint32(os.Getuid()),
		Excluded: []netip.AddrPort{netip.MustParseAddrPort(localproxy.Listen), netip.MustParseAddrPort(localproxy.RelayAddress())},
	}
}

func servePorts(args []string) error {
	if len(args) != 0 {
		return fmt.Errorf("usage: spotlight runner ports")
	}

	found, err := agentScanner().Scan()
	if err != nil {
		return err
	}

	return json.NewEncoder(os.Stdout).Encode(found)
}

var ownBinary = os.Executable

func runAsAgent(ctx context.Context, user *account.User, in []byte, into any, subcommand string) error {
	self, err := ownBinary()
	if err != nil {
		return err
	}

	running, cancel := context.WithTimeout(ctx, asAgentTimeout)
	defer cancel()

	cmd := exec.CommandContext(running, self, "runner", subcommand)
	cmd.SysProcAttr = user.SysProcAttr()
	cmd.Dir = "/"
	cmd.Env = account.Bare(nil)
	if in != nil {
		cmd.Stdin = bytes.NewReader(in)
	}
	out, err := cmd.Output()
	if err != nil {
		return fmt.Errorf("run %s as %s: %w", subcommand, user.Name, err)
	}

	if err := json.Unmarshal(out, into); err != nil {
		return fmt.Errorf("read what %s found: %w", subcommand, err)
	}
	return nil
}

func scanAs(ctx context.Context, user *account.User) func() ([]protocol.SandboxPort, error) {
	return func() ([]protocol.SandboxPort, error) {
		var found []protocol.SandboxPort
		if err := runAsAgent(ctx, user, nil, &found, "ports"); err != nil {
			return nil, err
		}
		return found, nil
	}
}
