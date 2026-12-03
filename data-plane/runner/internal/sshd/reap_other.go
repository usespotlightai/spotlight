//go:build !linux

package sshd

func reap(_ int, exiting func(), wait func()) {
	wait()
	exiting()
}
