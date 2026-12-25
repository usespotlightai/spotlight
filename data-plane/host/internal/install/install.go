package install

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"

	"usespotlight.ai/data-plane/console"
)

const (
	unitName = "spotlight-host"
	label    = "ai.usespotlight.host"

	StopExit = 3

	// StopLimit is how long the service lets the host stop. A sandbox may take two and a half minutes to save its
	// workspace, and the host then archives it and signs off.
	StopLimit = 4 * time.Minute
)

var stopSeconds = strconv.Itoa(int(StopLimit.Seconds()))

var errNoHome = errors.New("this user has no home directory")

// System is the machine whose services the package manages.
type System struct {
	OS   string
	UID  int
	Home string
	// Units is the directory of the system's own systemd units.
	Units string
	Run   func(ctx context.Context, name string, args ...string) (string, error)
}

// Here is this machine.
func Here() System {
	home, _ := os.UserHomeDir()
	return System{OS: runtime.GOOS, UID: os.Geteuid(), Home: home, Units: "/etc/systemd/system", Run: run}
}

type Service struct {
	Binary string
	Config string
}

func (m System) Install(s Service, out io.Writer) error {
	switch m.OS {
	case "linux":
		return m.systemd(s, out)
	case "darwin":
		return m.launchd(s, out)
	default:
		return fmt.Errorf("installing a service on %s is not supported; run spotlight host serve under your own supervisor", m.OS)
	}
}

func (m System) systemd(s Service, out io.Writer) error {
	system := m.root()
	path, err := m.unitPath()
	if err != nil {
		return err
	}
	if err := write(path, SystemdUnit(s, system)); err != nil {
		return err
	}

	for _, args := range [][]string{
		{"daemon-reload"},
		{"enable", unitName},
		{"restart", unitName},
	} {
		if err := m.systemctl(args...); err != nil {
			return err
		}
	}

	console.Step(out, fmt.Sprintf("Started the systemd service %s (%s)", unitName, path))
	if !system && !m.lingers() {
		fmt.Fprintf(out, "\nTo keep the host running after you log out, run:\n  loginctl enable-linger %s\n", os.Getenv("USER"))
	}

	return nil
}

// Docker Desktop, OrbStack and Colima each run per user, so a Mac host is a LaunchAgent, not a daemon.
func (m System) launchd(s Service, out io.Writer) error {
	path, logs, err := m.agentPaths()
	if err != nil {
		return err
	}
	if err := write(path, LaunchdPlist(s, logs)); err != nil {
		return err
	}

	_ = m.command("launchctl", "bootout", m.agent())
	if err := m.command("launchctl", "bootstrap", m.domain(), path); err != nil {
		return err
	}

	console.Step(out, fmt.Sprintf("Started the launchd agent %s (logs in %s)", label, logs))
	return nil
}

// Installed names the unit or agent file of an installed service.
func (m System) Installed() (string, bool) {
	var path string
	var err error
	switch m.OS {
	case "linux":
		path, err = m.unitPath()
	case "darwin":
		path, _, err = m.agentPaths()
	default:
		return "", false
	}
	if err != nil {
		return "", false
	}
	_, err = os.Stat(path)
	return path, err == nil
}

func (m System) Active() bool {
	switch m.OS {
	case "linux":
		return m.systemctl("is-active", "--quiet", unitName) == nil
	case "darwin":
		return m.command("launchctl", "print", m.agent()) == nil
	default:
		return false
	}
}

func (m System) Start(out io.Writer) error {
	path, err := m.installedPath()
	if err != nil {
		return err
	}

	if m.OS == "linux" {
		err = m.systemctl("start", unitName)
	} else if m.Active() {
		err = m.command("launchctl", "kickstart", m.agent())
	} else {
		err = m.command("launchctl", "bootstrap", m.domain(), path)
	}
	if err != nil {
		return err
	}

	console.Step(out, "Started the host")
	return nil
}

// sayItStops says that the wait for a running host to stop may be long, and reports if one runs.
func (m System) sayItStops(out io.Writer) bool {
	active := m.Active()
	if active {
		fmt.Fprintln(out, "The host is stopping. Saving a large workspace may take up to 4 minutes.")
	}
	return active
}

func (m System) Stop(out io.Writer) error {
	if _, err := m.installedPath(); err != nil {
		return err
	}

	active := m.sayItStops(out)
	var err error
	if m.OS == "linux" {
		err = m.systemctl("stop", unitName)
	} else if active {
		err = m.command("launchctl", "bootout", m.agent())
	}
	if err != nil {
		return err
	}

	console.Step(out, "Stopped the host")
	return nil
}

// Restart stops the host at once, with its sandboxes, and starts it again.
func (m System) Restart(out io.Writer) error {
	path, err := m.installedPath()
	if err != nil {
		return err
	}

	active := m.sayItStops(out)
	if m.OS == "linux" {
		err = m.systemctl("restart", unitName)
	} else if active {
		err = m.command("launchctl", "kickstart", "-k", m.agent())
	} else {
		err = m.command("launchctl", "bootstrap", m.domain(), path)
	}
	if err != nil {
		return err
	}

	console.Step(out, "Restarted the host")
	return nil
}

func (m System) Uninstall(out io.Writer) error {
	path, err := m.installedPath()
	if err != nil {
		return err
	}

	active := m.sayItStops(out)
	if m.OS == "linux" {
		if err := m.systemctl("disable", "--now", unitName); err != nil {
			return err
		}
	} else if active {
		if err := m.command("launchctl", "bootout", m.agent()); err != nil {
			return err
		}
	}

	if err := os.Remove(path); err != nil {
		return err
	}
	if m.OS == "linux" {
		if err := m.systemctl("daemon-reload"); err != nil {
			return err
		}
	}

	console.Step(out, fmt.Sprintf("Removed the service (%s)", path))
	return nil
}

// Logs reads the service's log: the journal on Linux, the agent's log file on macOS.
func (m System) Logs(follow bool, lines int) (*exec.Cmd, error) {
	if _, err := m.installedPath(); err != nil {
		return nil, err
	}

	if m.OS == "linux" {
		args := append(m.scope(), "--unit", unitName, "--lines", strconv.Itoa(lines), "--no-pager")
		if follow {
			args = append(args, "--follow")
		}
		return exec.Command("journalctl", args...), nil
	}

	_, logs, err := m.agentPaths()
	if err != nil {
		return nil, err
	}
	args := []string{"-n", strconv.Itoa(lines)}
	if follow {
		args = append(args, "-F")
	}
	return exec.Command("tail", append(args, logs)...), nil
}

func (m System) installedPath() (string, error) {
	if m.OS != "linux" && m.OS != "darwin" {
		return "", fmt.Errorf("a service on %s is not supported; run spotlight host serve under your own supervisor", m.OS)
	}
	path, ok := m.Installed()
	if !ok {
		return "", fmt.Errorf("the host is not installed as a service; to install it, run spotlight host init")
	}
	return path, nil
}

func (m System) unitPath() (string, error) {
	if m.root() {
		return filepath.Join(m.Units, unitName+".service"), nil
	}
	if m.Home == "" {
		return "", errNoHome
	}
	return filepath.Join(m.Home, ".config/systemd/user", unitName+".service"), nil
}

func (m System) agentPaths() (string, string, error) {
	if m.Home == "" {
		return "", "", errNoHome
	}
	return filepath.Join(m.Home, "Library/LaunchAgents", label+".plist"), filepath.Join(m.Home, "Library/Logs/spotlight-host.log"), nil
}

func (m System) scope() []string {
	if m.root() {
		return nil
	}
	return []string{"--user"}
}

func (m System) systemctl(args ...string) error {
	return m.command("systemctl", append(m.scope(), args...)...)
}

func (m System) domain() string {
	return "gui/" + strconv.Itoa(m.UID)
}

func (m System) agent() string {
	return m.domain() + "/" + label
}

func SystemdUnit(s Service, system bool) string {
	service := []string{
		"[Service]",
		"ExecStart=" + commandQuoted(s.Binary) + " host serve",
		"Environment=" + settingQuoted("SPOTLIGHT_HOST_CONFIG="+s.Config),
		"ExecReload=/bin/kill -HUP $MAINPID",
		"Restart=always",
		"RestartSec=5",
		"RestartPreventExitStatus=" + strconv.Itoa(StopExit),
		"KillMode=mixed",
		"TimeoutStopSec=" + stopSeconds,
	}
	wanted := "default.target"
	if system {
		service = append(service, "OOMScoreAdjust=-500")
		wanted = "multi-user.target"
	}

	return strings.Join(slices.Concat([]string{
		"[Unit]",
		"Description=Spotlight host: a fresh runner for every run",
		"After=network-online.target docker.service podman.socket",
		"Wants=network-online.target",
		"",
	}, service, []string{
		"",
		"[Install]",
		"WantedBy=" + wanted,
		"",
	}), "\n")
}

func settingQuoted(value string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`, "%", "%%").Replace(value) + `"`
}

// ExecStart= also expands $VARIABLES, which Environment= does not.
func commandQuoted(value string) string {
	return settingQuoted(strings.ReplaceAll(value, "$", "$$"))
}

func LaunchdPlist(s Service, logs string) string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>` + label + `</string>
  <key>ProgramArguments</key><array><string>` + escaped(s.Binary) + `</string><string>host</string><string>serve</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>SPOTLIGHT_HOST_CONFIG</key><string>` + escaped(s.Config) + `</string>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ExitTimeOut</key><integer>` + stopSeconds + `</integer>
  <key>StandardOutPath</key><string>` + escaped(logs) + `</string>
  <key>StandardErrorPath</key><string>` + escaped(logs) + `</string>
</dict>
</plist>
`
}

func escaped(value string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(value)
}

func run(ctx context.Context, name string, args ...string) (string, error) {
	output, err := exec.CommandContext(ctx, name, args...).CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("%s %s: %w\n%s", name, strings.Join(args, " "), err, strings.TrimSpace(string(output)))
	}
	return string(output), nil
}

func (m System) command(name string, args ...string) error {
	_, err := m.Run(context.Background(), name, args...)
	return err
}

func (m System) root() bool {
	return m.UID == 0
}

// Advised is a command as this user has to type it: a host that runs as root needs sudo.
func (m System) Advised(command string) string {
	if m.root() {
		return "sudo " + command
	}
	return command
}

func (m System) advisedSystemctl(args ...string) string {
	return m.Advised(strings.Join(slices.Concat([]string{"systemctl"}, m.scope(), args), " "))
}

func (m System) lingers() bool {
	value, err := m.Run(context.Background(), "loginctl", "show-user", os.Getenv("USER"), "--property=Linger", "--value")
	return err == nil && strings.TrimSpace(value) == "yes"
}
