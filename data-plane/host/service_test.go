package host

import (
	"bytes"
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/host/internal/config"
	"usespotlight.ai/data-plane/host/internal/install"
)

// serviced stands in for this machine, with a service whose limit in effect is given.
func serviced(t *testing.T, limit string) {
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
				return "TimeoutStopUSec=" + limit + "\n", nil
			}
			return "", nil
		}}
	}
	t.Cleanup(func() { here = before })
}

func TestWarnsOfAServiceThatMayKillTheHostBeforeItSavedAWorkspace(t *testing.T) {
	const (
		noHook   = "SPOTLIGHT_URL=https://spotlight.test\nSPOTLIGHT_POOL_TOKEN=pool-token\n"
		withHook = noHook + "SPOTLIGHT_WORKING_COPY_HOOK=/usr/local/bin/working-copy-hook\n"
	)

	for _, tc := range []struct {
		name, settings, limit string
		warns                 bool
	}{
		{"a short limit", withHook, "1min 30s", true},
		{"a short override", withHook, "3min 59s", true},
		{"the limit of this release", withHook, "4min", false},
		{"a longer override", withHook, "10min", false},
		{"no limit", withHook, "infinity", false},
		{"an answer it cannot read", withHook, "?", false},
		{"no hook", noHook, "1min 30s", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			settled(t, tc.settings)
			t.Setenv("SPOTLIGHT_WORKING_COPY_HOOK", "")
			serviced(t, tc.limit)

			var stop []check
			for _, each := range inspected(context.Background(), "v1", false).Checks {
				if each.Name == checkStopLimit {
					stop = append(stop, each)
				}
			}
			if (len(stop) == 1) != tc.warns || len(stop) > 1 {
				t.Fatalf("checks %+v", stop)
			}

			cfg, err := config.Load("v1")
			if err != nil {
				t.Fatal(err)
			}
			var log bytes.Buffer
			warnOfShortStop(context.Background(), cfg, slog.New(slog.NewTextHandler(&log, nil)))
			if lines := strings.Count(log.String(), "level=WARN"); (lines == 1) != tc.warns || lines > 1 {
				t.Errorf("logged %q", log.String())
			}
			if !tc.warns {
				return
			}

			if stop[0].Level != warned {
				t.Errorf("level %s", stop[0].Level)
			}
			for _, text := range []string{stop[0].Message + stop[0].Fix, log.String()} {
				for _, want := range []string{"spotlight host update-service", "spotlight host restart", "without --now"} {
					if !strings.Contains(text, want) {
						t.Errorf("lacks %q: %s", want, text)
					}
				}
			}
		})
	}
}

func TestRefusesToLoadTheServiceAgainWhileSandboxesRun(t *testing.T) {
	for running, want := range map[int]string{0: "", 1: "1 sandbox runs", 3: "3 sandboxes run"} {
		err := busy(running, nil)
		if (err == nil) != (want == "") || (err != nil && !strings.Contains(err.Error(), want)) {
			t.Errorf("%d: %v", running, err)
		}
	}
	if err := busy(0, context.DeadlineExceeded); err == nil {
		t.Error("goes on though it cannot tell whether sandboxes run")
	}
}
