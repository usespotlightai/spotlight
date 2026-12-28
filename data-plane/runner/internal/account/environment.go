package account

import (
	"os"
	"strings"

	"usespotlight.ai/data-plane/runner/internal/localproxy"
)

// The agent does not inherit runnerOnly variables. The agent can read its own env, and these variables contain the runner's token.
const runnerOnly = "SPOTLIGHT_"

var theRunners = []string{"HOME=", "USER=", "LOGNAME=", "SHELL="}

// Environment is what the runner has, without its own variables, and with extra. For the agent's user it holds no
// password of a proxy either: the agent, and the hooks and filters of its checkouts, can read all of it.
func Environment(extra map[string]string, as *User) []string {
	env := make([]string, 0, len(os.Environ())+len(extra)+5)
	var standIns map[string]string
	if as != nil {
		standIns = localproxy.WithoutPassword(os.Getenv)
	}

	for _, entry := range os.Environ() {
		if strings.HasPrefix(entry, runnerOnly) {
			continue
		}
		if as != nil && startsWithAny(entry, theRunners) {
			continue
		}
		name, value, _ := strings.Cut(entry, "=")
		if _, replaced := standIns[name]; replaced {
			continue
		}
		if as != nil && localproxy.IsProxyVariable(name) && localproxy.HasPassword(value) {
			continue
		}

		env = append(env, entry)
	}
	for name, value := range standIns {
		env = append(env, name+"="+value)
	}

	if as != nil {
		env = append(env,
			"HOME="+as.Home,
			"USER="+as.Name,
			"LOGNAME="+as.Name,
			"SHELL="+as.Shell,
		)
	}

	if as == nil && os.Getenv("SHELL") == "" {
		env = append(env, "SHELL="+DefaultShell)
	}

	env = append(env, "TERM=xterm-256color", "COLORTERM=truecolor")
	for key, value := range extra {
		env = append(env, key+"="+value)
	}

	return env
}

// Bare is the environment of a helper of the runner: where to look for programs, and extra. A helper that runs as the
// agent's user shows its environment to the agent, so nothing of the runner's own goes in.
func Bare(extra map[string]string) []string {
	env := []string{"PATH=" + os.Getenv("PATH")}
	for key, value := range extra {
		env = append(env, key+"="+value)
	}
	return env
}

func startsWithAny(entry string, prefixes []string) bool {
	for _, prefix := range prefixes {
		if strings.HasPrefix(entry, prefix) {
			return true
		}
	}

	return false
}
