package sshd

import (
	"os/exec"
	"runtime"
	"syscall"
	"testing"
)

func TestAProcessIsForgottenBeforeItsPidCanBeReused(t *testing.T) {
	cmd := exec.Command("true")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}

	var order []string
	present := false
	reap(cmd.Process.Pid, func() {
		order = append(order, "forgotten")
		present = syscall.Kill(cmd.Process.Pid, 0) == nil
	}, func() {
		order = append(order, "reaped")
		_ = cmd.Wait()
	})

	if runtime.GOOS != "linux" {
		if len(order) != 2 {
			t.Errorf("went %v", order)
		}
		return
	}
	if len(order) != 2 || order[0] != "forgotten" || !present {
		t.Errorf("went %v; the pid was still taken when forgotten: %t", order, present)
	}
}

func TestAForgottenProcessIsNotSignalled(t *testing.T) {
	cmd := exec.Command("sleep", "5")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	}()

	s := &session{process: cmd.Process}
	s.reaping()
	if s.signal(syscall.SIGTERM) {
		t.Error("a forgotten process was signalled")
	}
}
