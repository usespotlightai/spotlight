package skills

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func serving(t *testing.T, status int, body string) string {
	t.Helper()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/local-skills/setup" || r.Header.Get(clientHeader) != "cli/test" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}))
	t.Cleanup(server.Close)

	return server.URL
}

func adding(t *testing.T, address string, args ...string) (string, string, error) {
	t.Helper()

	root := t.TempDir()
	out := &bytes.Buffer{}

	err := cliAt(t, address, root, out).run(context.Background(), append([]string{"add"}, args...))

	return root, out.String(), err
}

func cliAt(t *testing.T, address, root string, out io.Writer) *cli {
	t.Helper()

	configDir := t.TempDir()

	return &cli{
		env: func(name string) string {
			return map[string]string{urlVar: address, "SPOTLIGHT_CONFIG_DIR": configDir}[name]
		},
		out:     out,
		version: "test",
		http:    http.DefaultClient,
		root:    func() (string, error) { return root, nil },
		rename:  os.Rename,
	}
}

func withSkill(t *testing.T, root, text string) {
	t.Helper()

	for _, folder := range []string{".claude/skills", ".agents/skills"} {
		path := filepath.Join(root, folder, "spotlight-setup/SKILL.md")
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func holds(t *testing.T, root, text string) {
	t.Helper()

	for _, folder := range []string{".claude/skills", ".agents/skills"} {
		got, err := os.ReadFile(filepath.Join(root, folder, "spotlight-setup/SKILL.md"))
		if err != nil {
			t.Fatal(err)
		}
		if string(got) != text {
			t.Fatalf("%s holds %q", folder, got)
		}
		entries, _ := os.ReadDir(filepath.Join(root, folder))
		if len(entries) != 1 {
			t.Fatalf("%s holds %v", folder, entries)
		}
	}
}

func TestAddWritesTheSkillForEachAgent(t *testing.T) {
	address := serving(t, http.StatusOK, `{"files":[{"path":"SKILL.md","text":"---\nname: spotlight-setup\n---\n"},{"path":"workflow.yml","text":"name: Spotlight\n"}]}`)

	root, out, err := adding(t, address, "setup")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, "Ask your agent: /spotlight-setup") {
		t.Fatalf("said %q", out)
	}

	for _, folder := range []string{".claude/skills", ".agents/skills"} {
		text, err := os.ReadFile(filepath.Join(root, folder, "spotlight-setup", "SKILL.md"))
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(text), "name: spotlight-setup") {
			t.Fatalf("%s holds %q", folder, text)
		}
		if _, err := os.Stat(filepath.Join(root, folder, "spotlight-setup", "workflow.yml")); err != nil {
			t.Fatal(err)
		}
	}
}

func TestAddReplacesTheFilesOfAnEarlierAdd(t *testing.T) {
	address := serving(t, http.StatusOK, `{"files":[{"path":"SKILL.md","text":"new"}]}`)
	root := t.TempDir()
	stale := filepath.Join(root, ".claude/skills/spotlight-setup/old.md")
	if err := os.MkdirAll(filepath.Dir(stale), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(stale, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}

	c := cliAt(t, address, root, io.Discard)
	if err := c.run(context.Background(), []string{"add", "setup"}); err != nil {
		t.Fatal(err)
	}

	if _, err := os.Stat(stale); !os.IsNotExist(err) {
		t.Fatalf("the earlier file is still there: %v", err)
	}
}

func TestAddWritesNothingForAFileOutsideTheSkillsFolder(t *testing.T) {
	for _, path := range []string{"../escape.md", "/etc/passwd", "a/../../escape.md", `..\escape.md`, ""} {
		address := serving(t, http.StatusOK, `{"files":[{"path":"SKILL.md","text":"x"},{"path":`+quote(path)+`,"text":"x"}]}`)

		root, _, err := adding(t, address, "setup")
		if err == nil {
			t.Fatalf("accepted %q", path)
		}
		if entries, _ := os.ReadDir(root); len(entries) != 0 {
			t.Fatalf("wrote %v for %q", entries, path)
		}
	}
}

func TestAddSaysWhenSpotlightHasNoSuchSkill(t *testing.T) {
	address := serving(t, http.StatusNotFound, `{"message":"No skill named setup"}`)

	_, _, err := adding(t, address, "setup")
	if err == nil || !strings.Contains(err.Error(), "no skill named setup") {
		t.Fatalf("got %v", err)
	}
}

func TestAddRefusesASkillWithoutFiles(t *testing.T) {
	address := serving(t, http.StatusOK, `{"files":[]}`)

	root, _, err := adding(t, address, "setup")
	if err == nil || !strings.Contains(err.Error(), "without files") {
		t.Fatalf("got %v", err)
	}
	if entries, _ := os.ReadDir(root); len(entries) != 0 {
		t.Fatalf("wrote %v", entries)
	}
}

func TestAddKeepsTheEarlierSkillWhenAWriteFails(t *testing.T) {
	address := serving(t, http.StatusOK, `{"files":[{"path":"SKILL.md","text":"new"},{"path":"SKILL.md/clash.md","text":"x"}]}`)
	root := t.TempDir()
	earlier := filepath.Join(root, ".claude/skills/spotlight-setup/SKILL.md")
	if err := os.MkdirAll(filepath.Dir(earlier), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(earlier, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}

	c := cliAt(t, address, root, io.Discard)
	if err := c.run(context.Background(), []string{"add", "setup"}); err == nil {
		t.Fatal("the add did not fail")
	}

	if text, _ := os.ReadFile(earlier); string(text) != "old" {
		t.Fatalf("the earlier skill holds %q", text)
	}
	entries, _ := os.ReadDir(filepath.Join(root, ".claude/skills"))
	if len(entries) != 1 {
		t.Fatalf("left %v", entries)
	}
}

func TestAddRefusesANameThatIsNotASkillName(t *testing.T) {
	_, _, err := adding(t, "http://localhost:1", "../setup")
	if err == nil || !strings.Contains(err.Error(), "not a skill name") {
		t.Fatalf("got %v", err)
	}
}

func quote(text string) string {
	return `"` + strings.ReplaceAll(text, `\`, `\\`) + `"`
}

func TestAddKeepsBothEarlierSkillsWhenTheSecondSwapFails(t *testing.T) {
	address := serving(t, http.StatusOK, `{"files":[{"path":"SKILL.md","text":"new"}]}`)
	root := t.TempDir()
	withSkill(t, root, "old")

	c := cliAt(t, address, root, io.Discard)
	c.rename = func(from, to string) error {
		staged := strings.Contains(from, filepath.Join(".agents", "skills", ".spotlight-setup-")) && !strings.HasSuffix(from, "-previous")
		if staged {
			return os.ErrPermission
		}
		return os.Rename(from, to)
	}
	if err := c.run(context.Background(), []string{"add", "setup"}); err == nil {
		t.Fatal("the add did not fail")
	}

	holds(t, root, "old")
}

func TestAddLeavesOnlyTheNewSkill(t *testing.T) {
	address := serving(t, http.StatusOK, `{"files":[{"path":"SKILL.md","text":"new"}]}`)
	root := t.TempDir()
	withSkill(t, root, "old")

	if err := cliAt(t, address, root, io.Discard).run(context.Background(), []string{"add", "setup"}); err != nil {
		t.Fatal(err)
	}

	holds(t, root, "new")
}
