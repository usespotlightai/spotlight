package install

import (
	"context"
	"fmt"
	"io"
	"math"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"usespotlight.ai/data-plane/console"
)

// NoLimit is the limit of a service that waits for the host for ever.
const NoLimit = time.Duration(math.MaxInt64)

// asksFor is how long systemd may take to say how it stops the host, so that a hanging one does not hold up its caller.
const asksFor = 3 * time.Second

// launchd gives a job without ExitTimeOut this long.
const launchdLimit = 20 * time.Second

// stopLines limit the stop in a service file: as earlier releases wrote them, and as this one does.
type stopLines struct{ old, now string }

var (
	unitStop  = stopLines{old: "TimeoutStopSec=90\n", now: "KillMode=mixed\nTimeoutStopSec=" + stopSeconds + "\n"}
	agentStop = stopLines{
		old: "<key>ExitTimeOut</key><integer>90</integer>",
		now: "<key>ExitTimeOut</key><integer>" + stopSeconds + "</integer>",
	}

	exitTimeOut = regexp.MustCompile(`<key>ExitTimeOut</key>\s*<integer>(\d+)</integer>`)
)

// releasedServices are the [Service] sections of all releases, the latest last.
var releasedServices = []struct {
	command string
	reloads bool
	scores  bool
}{
	{command: ""},
	{command: " host"},
	{command: " host", reloads: true},
	{command: " host serve", reloads: true},
	{command: " host serve", reloads: true, scores: true},
}

// ours says whether a release wrote the file, with any binary and settings, and any of the given stop lines.
func ours(system, body string, stop string) bool {
	if system == "linux" {
		return slices.ContainsFunc(unitForms(stop), func(form *regexp.Regexp) bool { return form.MatchString(body) })
	}
	return slices.ContainsFunc(agentForms(stop), func(form *regexp.Regexp) bool { return form.MatchString(body) })
}

func unitForms(stop string) []*regexp.Regexp {
	const quoted = `"(?:[^"\\\n]|\\.)*"`
	var forms []*regexp.Regexp
	for _, wanted := range []string{"default.target", "multi-user.target"} {
		for _, each := range releasedServices {
			reload, score := "", ""
			if each.reloads {
				reload = "ExecReload=/bin/kill -HUP $MAINPID\n"
			}
			if each.scores && wanted == "multi-user.target" {
				score = "OOMScoreAdjust=-500\n"
			}
			forms = append(forms, regexp.MustCompile(`^`+regexp.QuoteMeta(
				"[Unit]\nDescription=Spotlight host: a fresh runner for every run\n"+
					"After=network-online.target docker.service podman.socket\nWants=network-online.target\n\n[Service]\nExecStart=")+
				quoted+regexp.QuoteMeta(each.command+"\nEnvironment=")+
				strings.Replace(quoted, `"`, `"SPOTLIGHT_HOST_CONFIG=`, 1)+regexp.QuoteMeta(
				"\n"+reload+"Restart=always\nRestartSec=5\nRestartPreventExitStatus="+strconv.Itoa(StopExit)+"\n"+stop+score+
					"\n[Install]\nWantedBy="+wanted+"\n")+`$`))
		}
	}
	return forms
}

func agentForms(stop string) []*regexp.Regexp {
	const text = `[^<]*`
	now := regexp.QuoteMeta(strings.Replace(LaunchdPlist(Service{Binary: "BINARY", Config: "CONFIG"}, "LOGS"), agentStop.now, stop, 1))
	for _, each := range []string{"BINARY", "CONFIG", "LOGS"} {
		now = strings.ReplaceAll(now, "<string>"+each+"</string>", "<string>"+text+"</string>")
	}

	const arguments = "<string>host</string><string>serve</string>"
	var forms []*regexp.Regexp
	for _, each := range []string{"", "<string>host</string>", arguments} {
		forms = append(forms, regexp.MustCompile(`^`+strings.Replace(now, arguments, each, 1)+`$`))
	}
	return forms
}

// Stop is what the service manager does to the host and to its working copy hook when the service stops.
type Stop struct {
	// Limit is how long the host may take before it is killed: NoLimit also when the service manager does not say.
	Limit time.Duration
	// EndsHook says that a hook that is still saving is told to end together with the host.
	EndsHook bool
}

// Faults names what may lose a workspace that is still being saved, to follow the words "the service".
func (s Stop) Faults() string {
	var faults []string
	if s.Limit < StopLimit {
		faults = append(faults, "kills the host "+Seconds(s.Limit)+" after a stop")
	}
	if s.EndsHook {
		faults = append(faults, "ends the working copy hook as soon as a stop begins (KillMode=control-group)")
	}
	return strings.Join(faults, " and ")
}

// StopInEffect is how the installed service stops the host. On Linux systemd says it, with any setting of a customer
// that overrides the file. On macOS it is read from the file, so after an update it is only in effect once launchd has
// loaded the file again.
func (m System) StopInEffect(ctx context.Context) Stop {
	stop := Stop{Limit: NoLimit}
	path, installed := m.Installed()
	if !installed {
		return stop
	}

	if m.OS != "linux" {
		if limit, known := agentLimit(path); known {
			stop.Limit = limit
		}
		return stop
	}

	ctx, cancel := context.WithTimeout(ctx, asksFor)
	defer cancel()
	shown, err := m.Run(ctx, "systemctl", append(m.scope(), "show", unitName, "--property=TimeoutStopUSec", "--property=KillMode")...)
	if err != nil {
		return stop
	}
	killMode := ""
	for _, line := range strings.Split(shown, "\n") {
		if limit, ok := strings.CutPrefix(line, "TimeoutStopUSec="); ok {
			if limit, known := timeSpan(strings.TrimSpace(limit)); known {
				stop.Limit = limit
			}
		}
		if mode, ok := strings.CutPrefix(line, "KillMode="); ok {
			killMode = strings.TrimSpace(mode)
		}
	}

	// See systemd.kill(5). mixed and process signal only the host, and mixed kills the rest once the host has ended.
	switch killMode {
	case "control-group":
		stop.EndsHook = true
	case "none":
		stop.Limit = NoLimit
	}
	return stop
}

func agentLimit(path string) (time.Duration, bool) {
	body, err := os.ReadFile(path)
	if err != nil || !strings.Contains(string(body), "<plist") {
		return 0, false
	}
	found := exitTimeOut.FindSubmatch(body)
	if found == nil {
		return launchdLimit, true
	}
	seconds, err := strconv.Atoi(string(found[1]))
	switch {
	case err != nil:
		return 0, false
	case seconds == 0:
		return NoLimit, true
	}
	return time.Duration(seconds) * time.Second, true
}

// timeSpan reads a time as systemctl show prints it, such as 1min 30s.
func timeSpan(shown string) (time.Duration, bool) {
	if shown == "infinity" {
		return NoLimit, true
	}

	units := map[string]time.Duration{
		"us": time.Microsecond, "ms": time.Millisecond, "s": time.Second, "min": time.Minute, "h": time.Hour,
		"d": 24 * time.Hour, "w": 7 * 24 * time.Hour,
		"month": 30 * 24 * time.Hour, "y": 365 * 24 * time.Hour,
	}
	var total time.Duration
	parts := strings.Fields(shown)
	for _, part := range parts {
		number := strings.TrimRight(part, "abcdefghijklmnopqrstuvwxyz")
		amount, err := strconv.ParseFloat(number, 64)
		unit, known := units[part[len(number):]]
		if err != nil || !known {
			return 0, false
		}
		total += time.Duration(amount * float64(unit))
	}
	return total, len(parts) > 0
}

// Update brings the stop limit of this release into the service file that an earlier one wrote. The host runs on, and a
// file that a person edited stays as it is. systemd reads the new file at once, but launchd only when it loads the
// service again. That stops the host, so it is left to the person.
func (m System) Update(out io.Writer) error {
	path, err := m.installedPath()
	if err != nil {
		return err
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	body, stop := string(raw), agentStop
	if m.OS == "linux" {
		stop = unitStop
	}

	outdated := ours(m.OS, body, stop.old)
	if !outdated && !ours(m.OS, body, stop.now) {
		return m.edited(path)
	}
	state := "The service file " + path + " is up to date"
	if outdated {
		if err := write(path, strings.Replace(body, stop.old, stop.now, 1)); err != nil {
			return err
		}
		state = "Updated the service file " + path
	}

	if m.OS != "linux" {
		console.Step(out, fmt.Sprintf("%s. The host has 4 minutes to stop once macOS has loaded the file again. If you have not done this since the update: run %s and then %s, when no run works and nobody uses a sandbox in an editor.",
			state, m.Advised("spotlight host stop"), m.Advised("spotlight host start")))
		return nil
	}

	if err := m.systemctl("daemon-reload"); err != nil {
		if outdated {
			state = "The service file " + path + " has changed"
		}
		return fmt.Errorf("%s, but systemd did not read it. To give the host 4 minutes to stop, run: %s\n%w",
			state, m.advisedSystemctl("daemon-reload"), err)
	}
	if outdated {
		state += ". The host now has 4 minutes to stop. It did not restart."
	}
	console.Step(out, state)
	if faults := m.StopInEffect(context.Background()).Faults(); faults != "" {
		fmt.Fprintf(out, "  Another systemd file changes this: the service still %s. To see it: %s\n",
			faults, m.advisedSystemctl("cat", unitName))
	}
	return nil
}

func (m System) edited(path string) error {
	const why = "%s is not as Spotlight wrote it, so nothing changed. To give the host 4 minutes to stop, "
	if m.OS == "linux" {
		return fmt.Errorf(why+"set these lines under [Service]:\n\n%s\nThen run: %s",
			path, indented(unitStop.now), m.advisedSystemctl("daemon-reload"))
	}
	return fmt.Errorf(why+"set this line in it:\n\n%s\nThen, when no run works and nobody uses a sandbox in an editor: %s, then %s",
		path, indented(agentStop.now), m.Advised("spotlight host stop"), m.Advised("spotlight host start"))
}

func indented(lines string) string {
	return "  " + strings.ReplaceAll(strings.TrimSpace(lines), "\n", "\n  ") + "\n"
}

// Seconds names a limit the way the service files do.
func Seconds(limit time.Duration) string {
	return fmt.Sprintf("%d seconds", int(limit.Round(time.Second).Seconds()))
}
