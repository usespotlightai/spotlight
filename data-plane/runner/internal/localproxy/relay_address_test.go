package localproxy_test

import (
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"usespotlight.ai/data-plane/runner/internal/localproxy"
)

func writtenDownIn(t *testing.T, dir string) string {
	t.Helper()
	before := localproxy.RelayAddressPath
	localproxy.RelayAddressPath = filepath.Join(dir, "spotlight", "proxy-relay")
	t.Cleanup(func() { localproxy.RelayAddressPath = before })
	return localproxy.RelayAddressPath
}

func TestAProcessThatStartsLaterFindsTheRelay(t *testing.T) {
	path := writtenDownIn(t, t.TempDir())
	victim := filepath.Join(t.TempDir(), "victim")
	if err := os.WriteFile(victim, []byte("not touched"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(victim, path); err != nil {
		t.Fatal(err)
	}

	relay, err := localproxy.OpenRelay(
		&url.URL{Scheme: "http", Host: "egress:3128", User: url.UserPassword("a", "s3cret")},
		localproxy.Options{Listen: "127.0.0.1:0", Log: quiet})
	if err != nil {
		t.Fatal(err)
	}
	at := localproxy.RelayAddress()
	if err := relay.WriteDownAddress(); err != nil {
		t.Fatal(err)
	}
	// From here on, this process knows no more than one that starts later.
	_ = relay.Close()

	if got := localproxy.RelayAddress(); got != at || at == localproxy.Listen {
		t.Errorf("found the relay at %s, want %s", got, at)
	}
	if got, _ := os.ReadFile(victim); string(got) != "not touched" {
		t.Errorf("it wrote through a link: %q", got)
	}
	info, err := os.Lstat(path)
	if err != nil || info.Mode() != 0o600 {
		t.Errorf("the file is %v, %v", info.Mode(), err)
	}
	if got, _ := os.ReadFile(path); string(got) != at {
		t.Errorf("the file holds %q", got)
	}
	if err := localproxy.ForgetAddress(); err != nil {
		t.Fatal(err)
	}
	if got := localproxy.RelayAddress(); got != localproxy.Listen {
		t.Errorf("a forgotten relay is at %s", got)
	}
}

func TestReadsNoAddressThatTheRunnerDidNotWrite(t *testing.T) {
	path := writtenDownIn(t, t.TempDir())
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	elsewhere := filepath.Join(t.TempDir(), "elsewhere")
	if err := os.WriteFile(elsewhere, []byte("127.0.0.1:4000"), 0o600); err != nil {
		t.Fatal(err)
	}
	for name, place := range map[string]func() error{
		"a link":                    func() error { return os.Symlink(elsewhere, path) },
		"open to others":            func() error { return os.WriteFile(path, []byte("127.0.0.1:4000"), 0o644) },
		"an address of another one": func() error { return os.WriteFile(path, []byte("192.0.2.1:4000"), 0o600) },
		"no address":                func() error { return os.WriteFile(path, []byte("elsewhere"), 0o600) },
		"a folder":                  func() error { return os.Mkdir(path, 0o700) },
	} {
		if err := place(); err != nil {
			t.Fatal(err)
		}
		if got := localproxy.RelayAddress(); got != localproxy.Listen {
			t.Errorf("%s: %s", name, got)
		}
		_ = os.Remove(path)
	}
}
