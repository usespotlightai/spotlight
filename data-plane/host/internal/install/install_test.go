package install_test

import (
	"encoding/xml"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/host/internal/install"
)

var host = install.Service{Binary: "/usr/local/bin/spotlight", Config: "/etc/spotlight/host.env"}

func TestTheSystemdUnitRestartsTheHostAndLetsItsSandboxesStopInTime(t *testing.T) {
	unit := install.SystemdUnit(host, true)

	for _, want := range []string{
		`ExecStart="/usr/local/bin/spotlight" host serve`,
		`Environment="SPOTLIGHT_HOST_CONFIG=/etc/spotlight/host.env"`,
		"ExecReload=/bin/kill -HUP $MAINPID",
		"Restart=always",
		"RestartPreventExitStatus=3",
		"KillMode=mixed",
		"TimeoutStopSec=240",
		"OOMScoreAdjust=-500",
		"WantedBy=multi-user.target",
	} {
		if !strings.Contains(unit, want) {
			t.Errorf("the unit lacks %q:\n%s", want, unit)
		}
	}

	user := install.SystemdUnit(host, false)
	if !strings.Contains(user, "WantedBy=default.target") || strings.Contains(user, "OOMScoreAdjust") {
		t.Errorf("the user unit:\n%s", user)
	}
}

func TestTheLaunchdAgentIsAPlistThatKeepsTheHostAlive(t *testing.T) {
	plist := install.LaunchdPlist(install.Service{Binary: "/Users/a&b/bin/spotlight", Config: "/Users/a&b/.spotlight/host.env"}, "/tmp/host.log")

	if err := xml.Unmarshal([]byte(plist), new(struct{})); err != nil {
		t.Fatalf("not well-formed: %v\n%s", err, plist)
	}
	for _, want := range []string{"<key>KeepAlive</key><true/>", "<string>/Users/a&amp;b/bin/spotlight</string><string>host</string><string>serve</string>", "SPOTLIGHT_HOST_CONFIG", "<key>ExitTimeOut</key><integer>240</integer>"} {
		if !strings.Contains(plist, want) {
			t.Errorf("the agent lacks %q", want)
		}
	}
}

func TestTheSystemdUnitSurvivesAPathSystemdWouldOtherwiseExpand(t *testing.T) {
	unit := install.SystemdUnit(install.Service{Binary: "/opt/my $tools/spotlight", Config: "/etc/50%$HOME.env"}, true)

	for _, want := range []string{
		`ExecStart="/opt/my $$tools/spotlight" host serve`,
		`Environment="SPOTLIGHT_HOST_CONFIG=/etc/50%%$HOME.env"`,
	} {
		if !strings.Contains(unit, want) {
			t.Errorf("the unit lacks %q:\n%s", want, unit)
		}
	}
}
