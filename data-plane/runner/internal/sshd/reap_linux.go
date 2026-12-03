package sshd

import "golang.org/x/sys/unix"

func reap(pid int, exiting func(), wait func()) {
	var info unix.Siginfo
	for unix.Waitid(unix.P_PID, pid, &info, unix.WEXITED|unix.WNOWAIT, nil) == unix.EINTR {
	}
	exiting()
	wait()
}
