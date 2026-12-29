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
	"testing/synctest"
	"time"

	"usespotlight.ai/data-plane/host/internal/install"
)

const (
	lastUnit  = "testdata/37eb67238.system.service"
	lastAgent = "testdata/37eb67238.plist"
)

// released gives the service files that each earlier release wrote, named after the commit of its generator.
func released(t *testing.T, pattern string) map[string]string {
	t.Helper()
	paths, err := filepath.Glob(filepath.Join("testdata", pattern))
	if err != nil || len(paths) == 0 {
		t.Fatalf("no files %s: %v", pattern, err)
	}
	files := map[string]string{}
	for _, path := range paths {
		files[filepath.Base(path)] = read(t, path)
	}
	return files
}

func TestUpdatesTheUnitOfAnyReleaseWithoutARestart(t *testing.T) {
	for uid, pattern := range map[int]string{0: "*.system.service", 501: "*.user.service"} {
		for name, old := range released(t, pattern) {
			t.Run(name, func(t *testing.T) {
				m := newMachine(t, "linux", uid)
				put(t, m.unit(), old)

				if err := m.Update(new(bytes.Buffer)); err != nil {
					t.Fatal(err)
				}
				want := strings.Replace(old, "TimeoutStopSec=90\n", "KillMode=mixed\nTimeoutStopSec=240\n", 1)
				if got := read(t, m.unit()); got != want {
					t.Errorf("wrote\n%s", got)
				}
				reload := "systemctl daemon-reload"
				if uid != 0 {
					reload = "systemctl --user daemon-reload"
				}
				if !slices.Contains(m.ran, reload) {
					t.Errorf("ran %q", m.ran)
				}

				var out bytes.Buffer
				if err := m.Update(&out); err != nil || read(t, m.unit()) != want || !strings.Contains(out.String(), "up to date") {
					t.Errorf("a second update: %v, said %q", err, out.String())
				}
				for _, command := range m.ran {
					if command != reload && !strings.Contains(command, " show ") {
						t.Errorf("ran %q", command)
					}
				}
			})
		}
	}
}

func TestTheUpdatedFilesOfTheLastReleaseAreTheOnesInitWrites(t *testing.T) {
	linux := newMachine(t, "linux", 0)
	put(t, linux.unit(), read(t, lastUnit))
	if err := linux.Update(new(bytes.Buffer)); err != nil {
		t.Fatal(err)
	}
	unit := install.SystemdUnit(install.Service{Binary: "/opt/my $tools/spotlight", Config: "/etc/50% $x/host.env"}, true)
	if got := read(t, linux.unit()); got != unit {
		t.Errorf("wrote\n%s\nbut init writes\n%s", got, unit)
	}

	mac := newMachine(t, "darwin", 501)
	put(t, mac.agent(), read(t, lastAgent))
	if err := mac.Update(new(bytes.Buffer)); err != nil {
		t.Fatal(err)
	}
	agent := install.LaunchdPlist(
		install.Service{Binary: "/opt/my $tools/spotlight", Config: "/Users/a&b/host.env"}, "/Users/a&b/Library/Logs/spotlight-host.log")
	if got := read(t, mac.agent()); got != agent {
		t.Errorf("wrote\n%s\nbut init writes\n%s", got, agent)
	}
}

func TestUpdatesTheAgentOfAnyReleaseAndLeavesTheHostAlone(t *testing.T) {
	for name, old := range released(t, "*.plist") {
		t.Run(name, func(t *testing.T) {
			m := newMachine(t, "darwin", 501)
			put(t, m.agent(), old)

			for _, says := range []string{"Updated the service file " + m.agent(), "The service file " + m.agent() + " is up to date"} {
				var out bytes.Buffer
				if err := m.Update(&out); err != nil {
					t.Fatal(err)
				}
				if got := read(t, m.agent()); got != strings.Replace(old, "<integer>90</integer>", "<integer>240</integer>", 1) {
					t.Errorf("wrote\n%s", got)
				}
				const hint = "The host has 4 minutes to stop once macOS has loaded the file again. If you have not done this since the update: run spotlight host stop and then spotlight host start, when no run works and nobody uses a sandbox in an editor."
				if !strings.Contains(out.String(), says) || !strings.Contains(out.String(), hint) {
					t.Errorf("said %q", out.String())
				}
			}
			if len(m.ran) != 0 {
				t.Errorf("ran %q", m.ran)
			}
		})
	}
}

func TestAStopAndAStartLoadTheAgentAgain(t *testing.T) {
	m := newMachine(t, "darwin", 501)
	put(t, m.agent(), read(t, lastAgent))
	const loaded = "launchctl print gui/501/ai.usespotlight.host"
	m.during = func(command string) { m.fails[loaded] = m.fails[loaded] || strings.Contains(command, " bootout ") }

	if err := errors.Join(m.Stop(new(bytes.Buffer)), m.Start(new(bytes.Buffer))); err != nil {
		t.Fatal(err)
	}
	want := []string{"launchctl bootout gui/501/ai.usespotlight.host", "launchctl bootstrap gui/501 " + m.agent()}
	if ran := slices.DeleteFunc(slices.Clone(m.ran), func(command string) bool { return command == loaded }); !slices.Equal(ran, want) {
		t.Errorf("ran %q", m.ran)
	}
}

func TestSaysWhatToRunWhenSystemdDoesNotReadTheChangedFile(t *testing.T) {
	for uid, reload := range map[int]string{0: "systemctl daemon-reload", 501: "systemctl --user daemon-reload"} {
		m := newMachine(t, "linux", uid)
		put(t, m.unit(), read(t, map[int]string{0: lastUnit, 501: "testdata/37eb67238.user.service"}[uid]))
		m.fails[reload] = true

		advice := reload
		if uid == 0 {
			advice = "sudo " + reload
		}
		for _, says := range []string{"changed", "up to date"} {
			err := m.Update(new(bytes.Buffer))
			if err == nil {
				t.Fatal("said nothing")
			}
			for _, want := range []string{m.unit(), says, "run: " + advice, reload + " failed"} {
				if !strings.Contains(err.Error(), want) {
					t.Errorf("lacks %q: %v", want, err)
				}
			}
		}
	}
}

func TestDoesNotWaitLongForSystemdToSayHowTheServiceStops(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := newMachine(t, "linux", 0)
		put(t, m.unit(), read(t, lastUnit))
		m.Run = func(ctx context.Context, _ string, _ ...string) (string, error) {
			<-ctx.Done()
			return "", ctx.Err()
		}

		asked := time.Now()
		if stop := m.StopInEffect(t.Context()); stop != (install.Stop{Limit: install.NoLimit}) {
			t.Errorf("answered %+v", stop)
		}
		if waited := time.Since(asked); waited > 3*time.Second {
			t.Errorf("waited %s", waited)
		}
	})
}

func TestLeavesAServiceFileThatAPersonChangedAndPrintsTheLines(t *testing.T) {
	unit, plist := read(t, lastUnit), read(t, lastAgent)
	lines := []string{"KillMode=mixed", "TimeoutStopSec=240", "sudo systemctl daemon-reload"}

	for _, tc := range []struct {
		name, system, body string
		want               []string
	}{
		{"another line", "linux", strings.Replace(unit, "RestartSec=5\n", "RestartSec=5\nMemoryMax=8G\n", 1), lines},
		{"another limit", "linux", strings.Replace(unit, "TimeoutStopSec=90", "TimeoutStopSec=120", 1), lines},
		{"a comment at the end", "linux", unit + "# ours\n", lines},
		{"another command", "linux", strings.Replace(unit, " host serve", " host serve --x", 1), lines},
		{"another variable", "linux", strings.Replace(unit, "RestartSec=5\n", "RestartSec=5\nEnvironment=\"A=b\"\n", 1), lines},
		{"a line less", "linux", strings.Replace(unit, "Restart=always\n", "", 1), lines},
		{"an agent with another key", "darwin", strings.Replace(plist, "  <key>RunAtLoad", "  <key>Nice</key><integer>5</integer>\n  <key>RunAtLoad", 1),
			[]string{"<key>ExitTimeOut</key><integer>240</integer>", "spotlight host stop", "spotlight host start"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := newMachine(t, tc.system, 0)
			path := m.unit()
			if tc.system == "darwin" {
				path = m.agent()
			}
			put(t, path, tc.body)

			err := m.Update(new(bytes.Buffer))
			if err == nil {
				t.Fatal("said nothing")
			}
			for _, want := range append(tc.want, path) {
				if !strings.Contains(err.Error(), want) {
					t.Errorf("lacks %q: %v", want, err)
				}
			}
			if read(t, path) != tc.body {
				t.Error("changed the file")
			}
			if len(m.ran) != 0 {
				t.Errorf("ran %q", m.ran)
			}
		})
	}
}

const asksHowItStops = "show spotlight-host --property=TimeoutStopUSec --property=KillMode"

func TestSaysWhenAnotherFileStillEndsTheHostOrItsHookTooSoon(t *testing.T) {
	for _, tc := range []struct {
		name, answer string
		want, not    []string
	}{
		{"a short limit", "TimeoutStopUSec=1min\nKillMode=mixed\n", []string{"60 seconds", "sudo systemctl cat spotlight-host"}, []string{"KillMode"}},
		{"a hook that ends", "TimeoutStopUSec=4min\nKillMode=control-group\n", []string{"KillMode=control-group", "systemctl cat spotlight-host"}, []string{"seconds"}},
		{"both", "TimeoutStopUSec=1min\nKillMode=control-group\n", []string{"60 seconds", "KillMode=control-group"}, nil},
		{"neither", "TimeoutStopUSec=4min\nKillMode=mixed\n", nil, []string{"Another systemd file"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := newMachine(t, "linux", 0)
			put(t, m.unit(), read(t, lastUnit))
			m.answers["systemctl "+asksHowItStops] = tc.answer

			var out bytes.Buffer
			if err := m.Update(&out); err != nil {
				t.Fatal(err)
			}
			for _, want := range tc.want {
				if !strings.Contains(out.String(), want) {
					t.Errorf("lacks %q: %q", want, out.String())
				}
			}
			for _, not := range tc.not {
				if strings.Contains(out.String(), not) {
					t.Errorf("says %q: %q", not, out.String())
				}
			}
			if strings.Count(out.String(), "Another systemd file") > 1 {
				t.Errorf("says it twice: %q", out.String())
			}
		})
	}
}

func TestReadsHowTheServiceStops(t *testing.T) {
	for _, tc := range []struct {
		answer string
		want   install.Stop
	}{
		{"TimeoutStopUSec=1min 30s\nKillMode=control-group\n", install.Stop{Limit: 90 * time.Second, EndsHook: true}},
		{"KillMode=mixed\nTimeoutStopUSec=4min\n", install.Stop{Limit: 4 * time.Minute}},
		{"TimeoutStopUSec=1h 2min 3.500s\nKillMode=process\n", install.Stop{Limit: time.Hour + 2*time.Minute + 3500*time.Millisecond}},
		{"TimeoutStopUSec=1min\nKillMode=none\n", install.Stop{Limit: install.NoLimit}},
		{"TimeoutStopUSec=500ms\n", install.Stop{Limit: 500 * time.Millisecond}},
		{"TimeoutStopUSec=1d\n", install.Stop{Limit: 24 * time.Hour}},
		{"TimeoutStopUSec=infinity\nKillMode=control-group\n", install.Stop{Limit: install.NoLimit, EndsHook: true}},
		{"TimeoutStopUSec=soon\nKillMode=control-group\n", install.Stop{Limit: install.NoLimit, EndsHook: true}},
		{"TimeoutStopUSec=\nKillMode=\n", install.Stop{Limit: install.NoLimit}},
		{"", install.Stop{Limit: install.NoLimit}},
	} {
		m := newMachine(t, "linux", 501)
		put(t, m.unit(), "a unit of a customer")
		m.answers["systemctl --user "+asksHowItStops] = tc.answer
		if stop := m.StopInEffect(context.Background()); stop != tc.want {
			t.Errorf("%q: %+v", tc.answer, stop)
		}
	}

	for body, want := range map[string]time.Duration{
		"<plist><dict><key>ExitTimeOut</key>\n\t<integer>90</integer></dict></plist>": 90 * time.Second,
		"<plist><dict><key>ExitTimeOut</key><integer>0</integer></dict></plist>":      install.NoLimit,
		"<plist><dict></dict></plist>":                                                20 * time.Second,
		"bplist00":                                                                    install.NoLimit,
	} {
		m := newMachine(t, "darwin", 501)
		put(t, m.agent(), body)
		if stop := m.StopInEffect(context.Background()); stop != (install.Stop{Limit: want}) {
			t.Errorf("%q: %+v", body, stop)
		}
		if len(m.ran) != 0 {
			t.Errorf("ran %q", m.ran)
		}
	}
}

func TestWithoutAServiceThereIsNoLimitAndNothingToUpdate(t *testing.T) {
	for _, system := range []string{"linux", "darwin", "plan9"} {
		m := newMachine(t, system, 0)
		if stop := m.StopInEffect(context.Background()); stop != (install.Stop{Limit: install.NoLimit}) {
			t.Errorf("%s: %+v", system, stop)
		}
		if err := m.Update(new(bytes.Buffer)); err == nil {
			t.Errorf("%s: updated nothing and said nothing", system)
		}
		if _, err := os.Stat(m.unit()); err == nil {
			t.Errorf("%s: wrote a unit", system)
		}
	}
}
