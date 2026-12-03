package session

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/agentapi"
)

func TestNamesAPathByItsCheckoutWithinTheWorkspace(t *testing.T) {
	dir := t.TempDir()
	checkouts := []protocol.Checkout{{Path: "api"}, {Path: "web"}}

	within, err := checkedOutPaths(dir, checkouts, []string{
		filepath.Join(dir, "api", "src", "uploads"),
		filepath.Join(dir, "web"),
	})
	if err != nil {
		t.Fatal(err)
	}

	if strings.Join(within, " ") != "api/src/uploads web" {
		t.Errorf("named %v", within)
	}
}

func TestRejectsAPathOutsideTheCheckoutsNamingWhereToLook(t *testing.T) {
	dir := t.TempDir()
	checkouts := []protocol.Checkout{{Path: "api"}}

	for _, outside := range []string{
		"/etc/passwd",
		filepath.Join(dir, "notes.md"),
		filepath.Join(dir, "api", "..", "secrets"),
		filepath.Join(dir, "apis", "src"),
	} {
		_, err := checkedOutPaths(dir, checkouts, []string{outside})

		var rejected *agentapi.Error
		if !errors.As(err, &rejected) {
			t.Fatalf("%s: got %v", outside, err)
		}
		if !strings.Contains(rejected.Because, filepath.Join(dir, "api")) {
			t.Errorf("%s: the error names nowhere to look: %s", outside, rejected.Because)
		}
	}
}

func tidepool(t *testing.T) (string, []protocol.Checkout) {
	t.Helper()
	dir := t.TempDir()
	for _, each := range []string{"api/src/routes/incidents.ts", "api/test/a.test.ts", "ingest/handler.py", "probe/internal/runner/runner.go", "web/index.html"} {
		file := filepath.Join(dir, "qa-tidepool", filepath.FromSlash(each))
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}

	return dir, []protocol.Checkout{{Remote: "http://127.0.0.1:4100/run_1/qa-tidepool", Path: "qa-tidepool"}}
}

func TestRemembersThePathInTheRepositoryAnAgentMeant(t *testing.T) {
	dir, checkouts := tidepool(t)
	root := filepath.Join(dir, "qa-tidepool")

	for _, each := range []struct{ cwd, given, want string }{
		{root, "api/src/routes/incidents.ts", "qa-tidepool/api/src/routes/incidents.ts"},
		{filepath.Join(root, "api"), "src/routes", "qa-tidepool/api/src/routes"},
		{root, "qa-tidepool/api/src/routes/incidents.ts", "qa-tidepool/api/src/routes/incidents.ts"},
		{filepath.Join(root, "ingest"), "usespotlightai/qa-tidepool/ingest", "qa-tidepool/ingest"},
		{filepath.Join(root, "probe"), "repositories/usespotlightai/qa-tidepool/probe/internal/runner/runner.go", "qa-tidepool/probe/internal/runner/runner.go"},
		{root, "repositories/usespotlightai/qa-tidepool/web", "qa-tidepool/web"},
		{root, "usespotlightai/qa-tidepool/api/test", "qa-tidepool/api/test"},
		{filepath.Join(root, "api"), "api/test", "qa-tidepool/api/test"},
		{filepath.Join(root, "api"), "qa-tidepool/api/src", "qa-tidepool/api/src"},
		{root, "repositories/usespotlightai/qa-tidepool", "qa-tidepool"},
		{dir, "/workspace/qa-tidepool/web/index.html", "qa-tidepool/web/index.html"},
		{"", filepath.Join(root, "qa-tidepool", "api", "test"), "qa-tidepool/api/test"},
	} {
		given := each.given
		if !filepath.IsAbs(given) {
			given = filepath.Join(each.cwd, given)
		}

		within, err := rememberedPaths(dir, each.cwd, checkouts, []string{given})
		if err != nil {
			t.Errorf("%s from %s: %v", each.given, each.cwd, err)
			continue
		}
		if within[0] != each.want {
			t.Errorf("%s from %s: remembered %s, want %s", each.given, each.cwd, within[0], each.want)
		}
	}
}

func TestKeepsAFolderNamedLikeItsRepositoryWhenItIsThere(t *testing.T) {
	dir, checkouts := tidepool(t)
	if err := os.MkdirAll(filepath.Join(dir, "qa-tidepool", "qa-tidepool", "web"), 0o755); err != nil {
		t.Fatal(err)
	}

	within, err := rememberedPaths(dir, filepath.Join(dir, "qa-tidepool"), checkouts, []string{filepath.Join(dir, "qa-tidepool", "qa-tidepool", "web")})
	if err != nil || within[0] != "qa-tidepool/qa-tidepool/web" {
		t.Errorf("remembered %v, %v", within, err)
	}
}

func TestRefusesToRememberAPathThatIsNotInTheCheckout(t *testing.T) {
	dir, checkouts := tidepool(t)
	root := filepath.Join(dir, "qa-tidepool")

	_, err := rememberedPaths(dir, root, checkouts, []string{filepath.Join(root, "api", "src", "gone.ts")})

	var rejected *agentapi.Error
	if !errors.As(err, &rejected) || !strings.Contains(rejected.Because, "does not exist in this run's checkout") {
		t.Fatalf("got %v", err)
	}

	_, err = rememberedPaths(dir, root, checkouts, []string{"/etc/passwd"})
	if !errors.As(err, &rejected) || !strings.Contains(rejected.Because, "outside the repositories") {
		t.Fatalf("got %v", err)
	}
}

func TestReadsAPathWithoutTheNoiseAnAgentAddsToIt(t *testing.T) {
	got := pathReadings("probe/repositories/usespotlightai/qa-tidepool/probe/x.go", "usespotlightai", "qa-tidepool")
	want := []string{"probe/repositories/usespotlightai/qa-tidepool/probe/x.go", "probe/x.go"}
	if !slices.Equal(got, want) {
		t.Errorf("read %v", got)
	}
}

func TestReadsAPathWithTheCloneFolderSplicedInAfterTheWorkingDirectory(t *testing.T) {
	got := pathReadings("api/qa-tidepool/api/src", "usespotlightai", "qa-tidepool")
	if !slices.Contains(got, "api/src") {
		t.Errorf("read %v", got)
	}
	if got := pathReadings("lib/qa-tidepool/api/src", "usespotlightai", "qa-tidepool"); slices.Contains(got, "api/src") {
		t.Errorf("read %v", got)
	}
}

func TestNeverReadsAPathOutsideTheWorkspaceOrInAnotherCheckout(t *testing.T) {
	dir, checkouts := tidepool(t)
	checkouts = append(checkouts, protocol.Checkout{Remote: "https://github.com/usespotlightai/web.git", Path: "web"})
	if err := os.MkdirAll(filepath.Join(dir, "web", "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(dir, "qa-tidepool")

	for _, each := range []string{
		"/x/qa-tidepool/../../../etc/passwd",
		filepath.Join(root, "web", "src", "gone.ts"),
	} {
		within, err := rememberedPaths(dir, root, checkouts, []string{each})

		var rejected *agentapi.Error
		if !errors.As(err, &rejected) {
			t.Errorf("%s: remembered %v, %v", each, within, err)
		}
	}
}
