package runner

import (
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

const scanTimeout = 10 * time.Second

func servePorts(args []string) error {
	if len(args) != 0 {
		return fmt.Errorf("usage: spotlight runner ports")
	}

	found, err := ports.Scanner{
		Root:     "/proc",
		UID:      uint32(os.Getuid()),
		Excluded: []netip.AddrPort{netip.MustParseAddrPort(localproxy.Listen)},
	}.Scan()
	if err != nil {
		return err
	}

	return json.NewEncoder(os.Stdout).Encode(found)
}

// scanAs reads the listening ports as the agent: the runner has no CAP_SYS_PTRACE,
// so the kernel hides another user's /proc/<pid>/fd and cwd from it, even as root.
func scanAs(ctx context.Context, user *account.User) func() ([]protocol.SandboxPort, error) {
	return func() ([]protocol.SandboxPort, error) {
		self, err := os.Executable()
		if err != nil {
			return nil, err
		}

		scanning, cancel := context.WithTimeout(ctx, scanTimeout)
		defer cancel()

		cmd := exec.CommandContext(scanning, self, "runner", "ports")
		cmd.SysProcAttr = user.SysProcAttr()
		cmd.Dir = "/"
		out, err := cmd.Output()
		if err != nil {
			return nil, fmt.Errorf("scan the listening ports as %s: %w", user.Name, err)
		}

		var found []protocol.SandboxPort
		if err := json.Unmarshal(out, &found); err != nil {
			return nil, fmt.Errorf("read the listening ports: %w", err)
		}
		return found, nil
	}
}
