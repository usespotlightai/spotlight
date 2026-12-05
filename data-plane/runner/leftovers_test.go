package runner

import (
	"slices"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/ports"
)

func listener(port, pid int) ports.Listener {
	return ports.Listener{Port: protocol.SandboxPort{Port: port}, PID: pid}
}

func TestKeepsAServerWithoutSecretsAndTheProcessesAboveIt(t *testing.T) {
	sorted := sortListeners(
		[]ports.Listener{listener(5173, 41)},
		func(int) []int { return []int{40, 30} },
		func([]int) bool { return false },
	)

	if !sorted.servers[41] || !sorted.wrappers[40] || !sorted.wrappers[30] || len(sorted.restart) != 0 {
		t.Errorf("sorted %+v", sorted)
	}
}

func TestStartsAServerWithASecretAgainOncePerProcess(t *testing.T) {
	parents := map[int][]int{41: {40}, 42: {41, 40}, 51: {50}}
	secret := map[int]bool{40: true}

	sorted := sortListeners(
		[]ports.Listener{listener(5173, 41), listener(24678, 41), listener(3000, 42), listener(8000, 51)},
		func(pid int) []int { return parents[pid] },
		func(pids []int) bool { return slices.ContainsFunc(pids, func(pid int) bool { return secret[pid] }) },
	)

	if !slices.Equal(sorted.restart, []int{5173}) {
		t.Errorf("restart %v", sorted.restart)
	}
	if sorted.servers[41] || sorted.servers[42] || sorted.wrappers[40] {
		t.Errorf("kept a process that holds a secret: %+v", sorted)
	}
	if !sorted.servers[51] || !sorted.wrappers[50] {
		t.Errorf("did not keep the server without secrets: %+v", sorted)
	}
}
