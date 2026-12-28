package runner

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
)

const madeUpProxy = "http://run:made-up-password@127.0.0.1:1"

// The agent can read the environment of each process of its user.
func TestAHelperThatRunsAsTheAgentCarriesNothingOfTheRunner(t *testing.T) {
	if os.Getuid() != 0 {
		t.Skip("needs root")
	}
	t.Setenv("SPOTLIGHT_RUN_TOKEN", "made-up-token")
	t.Setenv("HTTPS_PROXY", madeUpProxy)
	dir := t.TempDir()
	for at := dir; at != os.TempDir() && at != "/"; at = filepath.Dir(at) {
		_ = os.Chmod(at, 0o755)
	}
	helper := filepath.Join(dir, "helper")
	script := "#!/bin/sh\nprintf '\"%s\"' \"$(env | tr '\\n' ' ')\"\n"
	if err := os.WriteFile(helper, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	before := ownBinary
	ownBinary = func() (string, error) { return helper, nil }
	t.Cleanup(func() { ownBinary = before })

	var env string
	if err := runAsAgent(context.Background(), &account.User{UID: 2000, GID: 2000}, nil, &env, "ports"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(env, "PATH=") || strings.Contains(env, "made-up") {
		t.Errorf("the helper has %q", env)
	}
}

func TestAKeptServerGetsTheRelayInPlaceOfTheProxysPassword(t *testing.T) {
	t.Setenv("HTTPS_PROXY", madeUpProxy)
	t.Setenv("http_proxy", madeUpProxy)
	t.Setenv("OF_THE_IMAGE", "kept")
	folder := t.TempDir()
	keeping(t, protocol.KeptServer{SandboxPort: protocol.SandboxPort{Port: 40129, Cwd: folder, Command: []string{"sh", "-c", "env > .got; mv .got got"}}})
	if started := startKept(40129, nil, "/"); !started.Started {
		t.Fatalf("started %+v", started)
	}
	var got []byte
	for end := time.Now().Add(10 * time.Second); len(got) == 0 && time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		got, _ = os.ReadFile(filepath.Join(folder, "got"))
	}
	hidesThePassword(t, string(got))
}

func hidesThePassword(t *testing.T, env string) {
	t.Helper()
	if strings.Contains(env, "made-up-password") {
		t.Error("it got the password of the egress proxy")
	}
	for _, want := range []string{"HTTPS_PROXY=http://127.0.0.1:3128", "http_proxy=http://127.0.0.1:3128", "OF_THE_IMAGE=kept"} {
		if !strings.Contains(env, want) {
			t.Errorf("%s is missing", want)
		}
	}
}

func TestARunSaysWhyItWouldHaveNoNetwork(t *testing.T) {
	for _, name := range []string{"HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "all_proxy"} {
		t.Setenv(name, "")
	}
	t.Setenv("ALL_PROXY", "socks5://run:made-up-password@127.0.0.1:1")
	_, err := runner{log: slog.New(slog.NewTextHandler(io.Discard, nil))}.openRelay()
	if err == nil || !strings.Contains(err.Error(), "no network") || strings.Contains(err.Error(), "made-up") {
		t.Errorf("got %v", err)
	}
}
