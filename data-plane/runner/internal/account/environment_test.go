package account_test

import (
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/runner/internal/account"
)

var agent = &account.User{Name: "agent", Home: "/home/agent", Shell: "/bin/sh"}

func TestTheAgentsUserGetsTheImagesVariablesAndNoSecretOfTheRunner(t *testing.T) {
	secret := "http://run:made-up@egress:3128"
	for _, name := range []string{"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy", "Https_Proxy"} {
		t.Setenv(name, secret)
	}
	t.Setenv("SPOTLIGHT_RUN_TOKEN", "made-up")
	t.Setenv("JAVA_HOME", "/opt/java")
	t.Setenv("HOME", "/root")

	env := account.Environment(map[string]string{"GIT_TERMINAL_PROMPT": "0"}, agent)
	if got := strings.Join(env, "\n"); strings.Contains(got, "made-up") {
		t.Errorf("it got a secret of the runner:\n%s", got)
	}
	for _, want := range []string{
		"JAVA_HOME=/opt/java", "HOME=/home/agent", "GIT_TERMINAL_PROMPT=0",
		"HTTPS_PROXY=http://127.0.0.1:3128", "all_proxy=http://127.0.0.1:3128",
		"NO_PROXY=localhost,127.0.0.1,::1", "no_proxy=localhost,127.0.0.1,::1",
	} {
		if !slices.Contains(env, want) {
			t.Errorf("%s is missing from %q", want, env)
		}
	}
	if slices.Contains(env, "HOME=/root") {
		t.Error("it looks for settings in the runner's home")
	}
}

func TestAProxyWithoutAPasswordStays(t *testing.T) {
	for _, name := range []string{"HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"} {
		t.Setenv(name, "http://proxy.example:8080")
	}
	if env := account.Environment(nil, agent); !slices.Contains(env, "HTTPS_PROXY=http://proxy.example:8080") {
		t.Errorf("got %q", env)
	}
}
