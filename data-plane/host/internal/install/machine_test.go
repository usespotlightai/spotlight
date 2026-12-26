package install_test

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/host/internal/install"
)

// machine is a computer whose service commands only get written down.
type machine struct {
	install.System
	ran     []string
	answers map[string]string
	fails   map[string]bool
	during  func(command string)
}

func newMachine(t *testing.T, system string, uid int) *machine {
	t.Helper()
	m := &machine{answers: map[string]string{}, fails: map[string]bool{}}
	m.System = install.System{OS: system, UID: uid, Home: t.TempDir(), Units: t.TempDir(), Run: func(_ context.Context, name string, args ...string) (string, error) {
		command := strings.Join(append([]string{name}, args...), " ")
		m.ran = append(m.ran, command)
		if m.during != nil {
			m.during(command)
		}
		if m.fails[command] {
			return "", errors.New(command + " failed")
		}
		return m.answers[command], nil
	}}
	return m
}

func (m *machine) unit() string {
	if m.UID == 0 {
		return filepath.Join(m.Units, "spotlight-host.service")
	}
	return filepath.Join(m.Home, ".config/systemd/user/spotlight-host.service")
}

func (m *machine) agent() string {
	return filepath.Join(m.Home, "Library/LaunchAgents/ai.usespotlight.host.plist")
}

func (m *machine) logs() string {
	return filepath.Join(m.Home, "Library/Logs/spotlight-host.log")
}

func put(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func read(t *testing.T, path string) string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

const waiting = "Saving a large workspace may take up to 4 minutes"

func TestSaysWhileTheHostStopsThatItMayTakeMinutes(t *testing.T) {
	stop := func(m *machine, out *bytes.Buffer) error { return m.Stop(out) }
	restart := func(m *machine, out *bytes.Buffer) error { return m.Restart(out) }
	uninstall := func(m *machine, out *bytes.Buffer) error { return m.Uninstall(out) }

	for _, tc := range []struct {
		name, system, stops string
		do                  func(*machine, *bytes.Buffer) error
	}{
		{"stop on Linux", "linux", "systemctl stop spotlight-host", stop},
		{"restart on Linux", "linux", "systemctl restart spotlight-host", restart},
		{"uninstall on Linux", "linux", "systemctl disable --now spotlight-host", uninstall},
		{"stop on macOS", "darwin", "launchctl bootout gui/0/ai.usespotlight.host", stop},
		{"restart on macOS", "darwin", "launchctl kickstart -k gui/0/ai.usespotlight.host", restart},
		{"uninstall on macOS", "darwin", "launchctl bootout gui/0/ai.usespotlight.host", uninstall},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := newMachine(t, tc.system, 0)
			put(t, m.unit(), install.SystemdUnit(host, true))
			put(t, m.agent(), install.LaunchdPlist(host, m.logs()))

			var out bytes.Buffer
			said := ""
			m.during = func(command string) {
				if command == tc.stops {
					said = out.String()
				}
			}
			if err := tc.do(m, &out); err != nil {
				t.Fatal(err)
			}
			if !slices.Contains(m.ran, tc.stops) {
				t.Fatalf("ran %q", m.ran)
			}
			if !strings.Contains(said, waiting) {
				t.Errorf("said %q before it waited", said)
			}
		})
	}
}

func TestSaysNothingOfAWaitWhenNoHostRuns(t *testing.T) {
	m := newMachine(t, "linux", 0)
	put(t, m.unit(), install.SystemdUnit(host, true))
	m.fails["systemctl is-active --quiet spotlight-host"] = true

	var out bytes.Buffer
	if err := m.Stop(&out); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out.String(), waiting) {
		t.Errorf("said %q", out.String())
	}
}
