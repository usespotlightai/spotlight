package runner

import (
	"encoding/json"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/config"
	"usespotlight.ai/data-plane/runner/internal/dial"
	"usespotlight.ai/data-plane/runner/internal/keptservers"
	"usespotlight.ai/data-plane/runner/internal/localproxy"
)

const listeningCheck = time.Second

const startingLimit = time.Minute

var now = time.Now

const startScript = `umask 022; log=$1; shift; exec "$@" >"$log" 2>&1 </dev/null`

var keptServersPath = keptservers.Path

func serveStart(args []string) error {
	if len(args) != 1 {
		return fmt.Errorf("usage: spotlight runner start <port>")
	}
	port, err := dial.Port(args[0])
	if err != nil {
		return err
	}

	cfg := config.LoadEditor()
	agentUser, err := account.LookupUser(cfg.AgentUser)
	if err != nil {
		return err
	}

	return json.NewEncoder(os.Stdout).Encode(startKept(port, agentUser, cfg.Workspace))
}

func startKept(port int, agentUser *account.User, workspace string) protocol.ServerStart {
	server, found, err := (&keptservers.Store{Path: keptServersPath}).Find(port)
	switch {
	case err != nil:
		return protocol.ServerStart{Error: err.Error()}
	case !found:
		return protocol.ServerStart{Error: fmt.Sprintf("this sandbox kept no server on port %d", port)}
	case len(server.Command) == 0:
		return protocol.ServerStart{Error: fmt.Sprintf("this sandbox has no command to start the server on port %d with, for example because the command was too long to keep", port)}
	}

	lock, err := os.OpenFile(startLockPath(port), os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		return protocol.ServerStart{Error: fmt.Sprintf("hold the start of port %d: %v", port, err)}
	}
	defer lock.Close()
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX); err != nil {
		return protocol.ServerStart{Error: fmt.Sprintf("hold the start of port %d: %v", port, err)}
	}

	switch {
	case listens(port):
		return protocol.ServerStart{Running: true}
	case stillStarting(lock, now()):
		return protocol.ServerStart{Started: true}
	}

	cmd := exec.Command("/bin/sh", append([]string{"-c", startScript, "sh", serverLog(port)}, server.Command...)...)
	cmd.Env = account.Environment(localproxy.WithoutPassword(os.Getenv), agentUser)
	cmd.Dir = workspace
	if info, err := os.Stat(server.Cwd); err == nil && info.IsDir() {
		cmd.Dir = server.Cwd
	}
	cmd.SysProcAttr = agentUser.SysProcAttr()
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.Setpgid = false
	cmd.SysProcAttr.Setsid = true

	if err := cmd.Start(); err != nil {
		return protocol.ServerStart{Error: fmt.Sprintf("start %s: %v", server.Command[0], err)}
	}
	go func() { _ = cmd.Wait() }()
	if err := lock.Truncate(0); err == nil {
		_, _ = fmt.Fprintf(lock, "%d %d", cmd.Process.Pid, now().Unix())
	}

	return protocol.ServerStart{Started: true}
}

func startLockPath(port int) string {
	return filepath.Join(filepath.Dir(keptServersPath), "start-"+strconv.Itoa(port))
}

func stillStarting(lock *os.File, at time.Time) bool {
	raw := make([]byte, 64)
	n, _ := lock.ReadAt(raw, 0)
	fields := strings.Fields(string(raw[:n]))
	if len(fields) != 2 {
		return false
	}
	pid, err := strconv.Atoi(fields[0])
	if err != nil || pid <= 0 {
		return false
	}
	since, err := strconv.ParseInt(fields[1], 10, 64)
	if err != nil || at.Sub(time.Unix(since, 0)) >= startingLimit {
		return false
	}
	return syscall.Kill(pid, 0) == nil
}

func serverLog(port int) string {
	return "/tmp/spotlight-server-" + strconv.Itoa(port) + ".log"
}

func listens(port int) bool {
	for _, address := range []string{"127.0.0.1", "::1"} {
		conn, err := net.DialTimeout("tcp", net.JoinHostPort(address, strconv.Itoa(port)), listeningCheck)
		if err == nil {
			_ = conn.Close()
			return true
		}
	}
	return false
}
