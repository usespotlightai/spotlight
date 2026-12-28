package localproxy

import (
	"errors"
	"fmt"
	"io"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"syscall"
)

// RelayAddressPath is where the runner writes down the address of its relay, for its processes that start later, such
// as the SSH server. Only root reads it.
var RelayAddressPath = "/run/spotlight/proxy-relay"

// relayAddress is where this process has its relay open.
var relayAddress atomic.Pointer[string]

// RelayAddress is where the relay of the runner is.
func RelayAddress() string {
	if at := relayAddress.Load(); at != nil {
		return *at
	}
	if at, err := writtenAddress(); err == nil {
		return at
	}
	return Listen
}

// WriteDownAddress lets the runner's other processes find this relay. The file is always a new one, so what an earlier
// runner or anyone else left at its path is neither used nor followed.
func (r *Relay) WriteDownAddress() error {
	if err := ForgetAddress(); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(RelayAddressPath), 0o755); err != nil {
		return fmt.Errorf("make room for the address of the proxy relay: %w", err)
	}
	file, err := os.OpenFile(RelayAddressPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL|syscall.O_NOFOLLOW, 0o600)
	if err != nil {
		return fmt.Errorf("write down the address of the proxy relay: %w", err)
	}
	_, err = file.WriteString(r.listener.Addr().String())
	if err := errors.Join(err, file.Close()); err != nil {
		return fmt.Errorf("write down the address of the proxy relay: %w", err)
	}
	return nil
}

// ForgetAddress removes the address an earlier runner wrote down.
func ForgetAddress() error {
	if err := os.Remove(RelayAddressPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("remove the address of an earlier proxy relay: %w", err)
	}
	return nil
}

func writtenAddress() (string, error) {
	file, err := os.OpenFile(RelayAddressPath, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return "", err
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil {
		return "", err
	}
	stat, known := info.Sys().(*syscall.Stat_t)
	if !known || !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 || int(stat.Uid) != os.Geteuid() {
		return "", errors.New("the runner did not write this file")
	}

	written, err := io.ReadAll(io.LimitReader(file, 64))
	if err != nil {
		return "", err
	}
	at, err := netip.ParseAddrPort(strings.TrimSpace(string(written)))
	if err != nil || !at.Addr().IsLoopback() {
		return "", errors.New("it holds no address of this machine")
	}
	return at.String(), nil
}
