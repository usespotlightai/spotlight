package host

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/host/internal/config"
	"usespotlight.ai/data-plane/host/internal/install"
)

// TestMain gives every test a machine without a service, so that none can reach the real one of this computer.
func TestMain(m *testing.M) {
	empty, err := os.MkdirTemp("", "spotlight-host-test")
	if err != nil {
		panic(err)
	}
	here = func() install.System {
		return install.System{OS: "linux", UID: 501, Home: empty, Units: empty, Run: func(_ context.Context, name string, args ...string) (string, error) {
			return "", fmt.Errorf("a test ran %s %q", name, args)
		}}
	}
	code := m.Run()
	_ = os.RemoveAll(empty)
	os.Exit(code)
}

// serviced stands in for this machine, with a service whose limit and KillMode in effect are given.
func serviced(t *testing.T, limit, killMode string) {
	t.Helper()
	home, before := t.TempDir(), here
	unit := filepath.Join(home, ".config/systemd/user/spotlight-host.service")
	if err := os.MkdirAll(filepath.Dir(unit), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(unit, []byte("a unit"), 0o644); err != nil {
		t.Fatal(err)
	}
	here = func() install.System {
		return install.System{OS: "linux", UID: 501, Home: home, Run: func(_ context.Context, _ string, args ...string) (string, error) {
			if slices.Contains(args, "show") {
				return "TimeoutStopUSec=" + limit + "\nKillMode=" + killMode + "\n", nil
			}
			return "", nil
		}}
	}
	t.Cleanup(func() { here = before })
}

func TestWarnsOfAServiceThatMayEndTheHostOrItsHookBeforeAWorkspaceIsSaved(t *testing.T) {
	const (
		noHook   = "SPOTLIGHT_URL=https://spotlight.test\nSPOTLIGHT_POOL_TOKEN=pool-token\n"
		withHook = noHook + "SPOTLIGHT_WORKING_COPY_HOOK=/usr/local/bin/working-copy-hook\n"
	)

	for _, tc := range []struct {
		name, settings, limit, killMode string
		// What the warning names, or nothing when there is none.
		wants, not []string
	}{
		{"the unit of an earlier release", withHook, "1min 30s", "control-group", []string{"90 seconds after a stop", "KillMode=control-group"}, nil},
		{"a short limit", withHook, "3min 59s", "mixed", []string{"239 seconds after a stop"}, []string{"KillMode"}},
		{"a long override that still ends the hook", withHook, "10min", "control-group", []string{"KillMode=control-group"}, []string{"seconds"}},
		{"a limit it cannot read, and a hook that ends", withHook, "?", "control-group", []string{"KillMode=control-group"}, []string{"seconds"}},
		{"a short limit that spares the hook", withHook, "1min 30s", "process", []string{"90 seconds after a stop"}, []string{"KillMode"}},
		{"the unit of this release", withHook, "4min", "mixed", nil, nil},
		{"a longer override", withHook, "10min", "process", nil, nil},
		{"no limit", withHook, "infinity", "mixed", nil, nil},
		{"a service that kills nothing", withHook, "1min 30s", "none", nil, nil},
		{"an answer it cannot read", withHook, "?", "?", nil, nil},
		{"no hook", noHook, "1min 30s", "control-group", nil, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			settled(t, tc.settings)
			t.Setenv("SPOTLIGHT_WORKING_COPY_HOOK", "")
			serviced(t, tc.limit, tc.killMode)
			warns := tc.wants != nil

			var stop []check
			for _, each := range inspected(context.Background(), "v1", false).Checks {
				if each.Name == checkStop {
					stop = append(stop, each)
				}
			}
			if (len(stop) == 1) != warns || len(stop) > 1 {
				t.Fatalf("checks %+v", stop)
			}

			cfg, err := config.Load("v1")
			if err != nil {
				t.Fatal(err)
			}
			var log bytes.Buffer
			warnOfHarmfulStop(context.Background(), cfg, slog.New(slog.NewTextHandler(&log, nil)))
			if lines := strings.Count(log.String(), "level=WARN"); (lines == 1) != warns || lines > 1 {
				t.Errorf("logged %q", log.String())
			}
			if !warns {
				return
			}

			if stop[0].Level != warned {
				t.Errorf("level %s", stop[0].Level)
			}
			for _, text := range []string{stop[0].Message + stop[0].Fix, log.String()} {
				for _, want := range append(tc.wants, "spotlight host update-service", "spotlight host restart", "without --now") {
					if !strings.Contains(text, want) {
						t.Errorf("lacks %q: %s", want, text)
					}
				}
				for _, not := range tc.not {
					if strings.Contains(text, not) {
						t.Errorf("says %q: %s", not, text)
					}
				}
			}
		})
	}
}

func TestNamesSudoWhenTheHostRunsAsRoot(t *testing.T) {
	settled(t, "SPOTLIGHT_URL=https://spotlight.test\nSPOTLIGHT_POOL_TOKEN=pool-token\nSPOTLIGHT_WORKING_COPY_HOOK=/hook\n")
	t.Setenv("SPOTLIGHT_WORKING_COPY_HOOK", "")
	serviced(t, "1min 30s", "mixed")
	user := here()

	for uid, sudo := range map[int]string{0: "sudo ", 501: ""} {
		here = func() install.System {
			m := user
			m.UID, m.Units = uid, filepath.Join(m.Home, ".config/systemd/user")
			return m
		}
		cfg, err := config.Load("v1")
		if err != nil {
			t.Fatal(err)
		}
		var log bytes.Buffer
		warnOfHarmfulStop(context.Background(), cfg, slog.New(slog.NewTextHandler(&log, nil)))
		texts := []string{log.String()}
		for _, each := range inspected(context.Background(), "v1", false).Checks {
			if each.Name == checkStop {
				texts = append(texts, each.Fix)
			}
		}
		if len(texts) != 2 {
			t.Fatalf("%d: no check", uid)
		}
		for _, text := range texts {
			for _, command := range []string{"spotlight host update-service", "spotlight host restart, without --now"} {
				if !strings.Contains(text, sudo+command) || strings.Contains(text, "sudo ") != (sudo != "") {
					t.Errorf("%d: %s", uid, text)
				}
			}
		}
	}
}

func TestNoTestReachesTheServiceOfThisMachine(t *testing.T) {
	m := here()
	if path, installed := m.Installed(); installed {
		t.Errorf("sees %s", path)
	}
	if _, err := m.Run(context.Background(), "true"); err == nil {
		t.Error("runs commands")
	}
}
