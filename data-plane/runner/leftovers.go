package runner

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"os"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/ports"
)

type leftoversAsked struct {
	Variables []string `json:"variables"`
}

type leftovers struct {
	Stopped int                    `json:"stopped"`
	Kept    []protocol.SandboxPort `json:"kept"`
	Restart []int                  `json:"restart"`
	Error   string                 `json:"error,omitempty"`
}

func serveLeftovers(args []string) error {
	if len(args) != 0 {
		return fmt.Errorf("usage: spotlight runner leftovers")
	}

	var asked leftoversAsked
	if raw, err := io.ReadAll(os.Stdin); err == nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, &asked); err != nil {
			return fmt.Errorf("read what to keep: %w", err)
		}
	}

	return json.NewEncoder(os.Stdout).Encode(stopLeftoversAsAgent(asked))
}

func stopLeftoversAsAgent(asked leftoversAsked) leftovers {
	found := leftovers{Kept: []protocol.SandboxPort{}, Restart: []int{}}
	user := &account.User{UID: uint32(os.Getuid())}

	listeners, err := agentScanner().Listeners()
	if err != nil {
		found.Error = fmt.Sprintf("could not read the listening ports, so every process stops: %v", err)
	}

	kept := sortListeners(listeners, user.AncestorsOf, func(pids []int) bool {
		return holdsARunVariable(pids, asked.Variables)
	})
	kept.servers[os.Getpid()] = true
	for _, each := range listeners {
		found.Kept = append(found.Kept, each.Port)
	}
	found.Restart = kept.restart

	stopped, err := user.StopProcesses(func(pid int) bool {
		return kept.wrappers[pid] || account.DescendsFrom(pid, kept.servers)
	})
	found.Stopped = stopped
	if err != nil {
		found.Error = err.Error()
	}
	return found
}

type sortedListeners struct {
	servers  map[int]bool
	wrappers map[int]bool
	restart  []int
}

func sortListeners(listeners []ports.Listener, ancestorsOf func(int) []int, holdsARunVariable func([]int) bool) sortedListeners {
	sorted := sortedListeners{servers: map[int]bool{}, wrappers: map[int]bool{}, restart: []int{}}
	lineage := map[int][]int{}
	restarting := map[int]bool{}
	for _, each := range listeners {
		lineage[each.PID] = ancestorsOf(each.PID)
		if holdsARunVariable(append([]int{each.PID}, lineage[each.PID]...)) {
			restarting[each.PID] = true
		}
	}

	restarted := map[int]bool{}
	for _, each := range listeners {
		switch {
		case !restarting[each.PID]:
			sorted.servers[each.PID] = true
			for _, ancestor := range lineage[each.PID] {
				sorted.wrappers[ancestor] = true
			}
		case !restarted[each.PID] && !anyOf(lineage[each.PID], restarting):
			restarted[each.PID] = true
			sorted.restart = append(sorted.restart, each.Port.Port)
		}
	}
	return sorted
}

func holdsARunVariable(pids []int, names []string) bool {
	for _, pid := range pids {
		if account.HoldsAnyVariable(pid, names) {
			return true
		}
	}
	return false
}

func anyOf(pids []int, in map[int]bool) bool {
	for _, pid := range pids {
		if in[pid] {
			return true
		}
	}
	return false
}

func (r runner) stopLeftovers(ctx context.Context, log *slog.Logger) {
	if r.agentUser == nil {
		return
	}

	asked, err := json.Marshal(leftoversAsked{Variables: r.sandbox.RunVariables()})
	if err != nil {
		log.Warn("could not say which variables the last run had", "error", err)
		return
	}

	var found leftovers
	if err := runAsAgent(ctx, r.agentUser, asked, &found, "leftovers"); err != nil {
		log.Warn("could not sort the processes the last run left, so every one stops", "error", err)
		if _, err := r.agentUser.StopProcesses(func(int) bool { return false }); err != nil {
			log.Warn("could not stop every process the last run left", "error", err)
		}
		return
	}
	if found.Error != "" {
		log.Warn("could not stop every process the last run left", "error", found.Error)
	}
	if found.Stopped > 0 {
		log.Info("stopped the processes the last run left", "count", found.Stopped)
	}
	if len(found.Kept) == 0 {
		return
	}

	log.Info("kept the servers the last run left", "ports", portsOf(found.Kept))
	kept := make([]protocol.KeptServer, len(found.Kept))
	for i, each := range r.titled(ctx, found.Kept) {
		kept[i] = protocol.KeptServer{SandboxPort: each}
	}
	if err := r.keep(ctx, kept); err != nil {
		log.Warn("could not record the servers the last run left", "error", err)
	}

	for _, port := range found.Restart {
		started := startKept(port, r.agentUser, r.cfg.Workspace)
		if started.Error != "" {
			log.Warn("could not start a server again without the run's variables", "port", port, "error", started.Error)
			continue
		}
		log.Info("started a server again without the run's variables", "port", port)
	}
}

func (r runner) keep(ctx context.Context, servers []protocol.KeptServer) error {
	kept, err := r.servers.Keep(servers)
	if err != nil {
		return err
	}
	if r.archives == nil {
		return nil
	}
	return r.archives.KeepServers(ctx, kept)
}

func portsOf(servers []protocol.SandboxPort) []int {
	found := make([]int, len(servers))
	for i, each := range servers {
		found[i] = each.Port
	}
	return found
}
