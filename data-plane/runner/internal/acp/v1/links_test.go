package v1_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/acp"
	v1 "usespotlight.ai/data-plane/runner/internal/acp/v1"
)

type fileAsk struct {
	Method string `json:"method"`
	Params struct {
		Path    string `json:"path"`
		Content string `json:"content,omitempty"`
	} `json:"params"`
}

type fileAnswer struct {
	Result *struct {
		Content string `json:"content"`
	} `json:"result"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

func reads(path string) fileAsk {
	ask := fileAsk{Method: "fs/read_text_file"}
	ask.Params.Path = path
	return ask
}

func writes(path, content string) fileAsk {
	ask := fileAsk{Method: "fs/write_text_file"}
	ask.Params.Path, ask.Params.Content = path, content
	return ask
}

// asksForFiles is a harness that asks for each file in turn and leaves the answers in answers.json.
const asksForFiles = `
const asks = ASKS, answers = [];
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
let buffered = "", promptId = null;
const next = () => {
  if (answers.length < asks.length) return send({ jsonrpc: "2.0", id: 900 + answers.length, ...asks[answers.length] });
  require("fs").writeFileSync("answers.json", JSON.stringify(answers));
  send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn" } });
};
process.stdin.on("data", (chunk) => {
  buffered += chunk.toString();
  const lines = buffered.split("\n");
  buffered = lines.pop();
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } });
    if (msg.method === "session/prompt") { promptId = msg.id; next(); }
    if (msg.id >= 900) { answers.push({ result: msg.result, error: msg.error }); next(); }
  }
});
`

// asked runs a harness as the user in root, which asks the runner for the files.
func asked(t *testing.T, root string, as *account.User, asks ...fileAsk) []fileAnswer {
	t.Helper()
	wanted, err := json.Marshal(asks)
	if err != nil {
		t.Fatal(err)
	}
	script := pretend(t, strings.Replace(asksForFiles, "ASKS", string(wanted), 1))
	for dir := filepath.Dir(script); dir != os.TempDir() && dir != "/"; dir = filepath.Dir(dir) {
		_ = os.Chmod(dir, 0o755)
	}

	ctx, stop := context.WithTimeout(context.Background(), 60*time.Second)
	defer stop()
	client, err := v1.Start(ctx, acp.Options{Executable: script, Root: root, As: account.OwnerOf(as)})
	if err != nil {
		t.Fatalf("start: %v", err)
	}
	defer client.Close()
	if _, err := client.Prompt(ctx, "ask"); err != nil {
		t.Fatalf("prompt: %v", err)
	}

	raw, err := os.ReadFile(filepath.Join(root, "answers.json"))
	if err != nil {
		t.Fatal(err)
	}
	var answers []fileAnswer
	if err := json.Unmarshal(raw, &answers); err != nil {
		t.Fatal(err)
	}
	return answers
}

func linked(t *testing.T, to, at string) {
	t.Helper()
	if err := os.Symlink(to, at); err != nil {
		t.Fatal(err)
	}
}

func written(t *testing.T, path, content string, mode os.FileMode) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), mode); err != nil {
		t.Fatal(err)
	}
}

func TestFollowsALinkThatStaysInTheWorkspace(t *testing.T) {
	root := t.TempDir()
	written(t, filepath.Join(root, "real.txt"), "hello", 0o644)
	linked(t, "real.txt", filepath.Join(root, "near"))
	linked(t, filepath.Join(root, "real.txt"), filepath.Join(root, "whole"))

	answers := asked(t, root, nil, reads("near"), reads("whole"), writes("near", "changed\n\n"), reads("real.txt"),
		writes("new/deep/file.txt", ""), reads("new/deep/file.txt"), reads("absent.txt"))
	for at, want := range map[int]string{0: "hello", 1: "hello", 3: "changed\n\n", 5: ""} {
		if got := answers[at]; got.Result == nil || got.Result.Content != want {
			t.Errorf("answer %d is %+v, want %q", at, got, want)
		}
	}
	if got := answers[6]; got.Error == nil || !strings.Contains(got.Error.Message, "no such file or directory") {
		t.Errorf("a file that is not there gave %+v", got)
	}
}

func TestAPipeDoesNotHoldTheRunner(t *testing.T) {
	root := t.TempDir()
	if err := syscall.Mkfifo(filepath.Join(root, "pipe"), 0o644); err != nil {
		t.Fatal(err)
	}

	answers := asked(t, root, nil, reads("pipe"), writes("pipe", "x"), reads("."))
	for at, got := range answers {
		if got.Error == nil {
			t.Errorf("answer %d is %+v, want an error", at, got)
		}
	}
}

func TestRefusesAFileThatIsTooLarge(t *testing.T) {
	root := t.TempDir()
	written(t, filepath.Join(root, "large"), "", 0o644)
	if err := os.Truncate(filepath.Join(root, "large"), 64<<20+1); err != nil {
		t.Fatal(err)
	}
	if got := asked(t, root, nil, reads("large"))[0]; got.Error == nil || !strings.Contains(got.Error.Message, "file too large") {
		t.Errorf("a file of more than 64 MB gave no refusal: %+v", got.Error)
	}
}

// Runs as root with an agent user, as in the runner image.
func TestAFileOfTheRunnerStaysClosedBehindALink(t *testing.T) {
	name := os.Getenv("SPOTLIGHT_AGENT_USER")
	if os.Getuid() != 0 || name == "" {
		t.Skip("needs root and an agent user")
	}
	agent, err := account.LookupUser(name)
	if err != nil {
		t.Fatal(err)
	}

	t.Setenv("HTTPS_PROXY", "http://run:made-up-password@127.0.0.1:1")
	root, private := t.TempDir(), t.TempDir()
	for dir := root; dir != os.TempDir() && dir != "/"; dir = filepath.Dir(dir) {
		_ = os.Chmod(dir, 0o755)
	}
	secret, settings := filepath.Join(private, "secret"), filepath.Join(private, "settings")
	written(t, secret, "made-up-secret", 0o600)
	written(t, settings, "of the runner", 0o644)
	linked(t, secret, filepath.Join(root, "secret"))
	linked(t, fmt.Sprintf("/proc/%d/environ", os.Getpid()), filepath.Join(root, "environ"))
	linked(t, "/proc/self/environ", filepath.Join(root, "self"))
	linked(t, settings, filepath.Join(root, "settings"))
	linked(t, private, filepath.Join(root, "folder"))
	if err := os.Lchown(root, int(agent.UID), int(agent.GID)); err != nil {
		t.Fatal(err)
	}

	answers := asked(t, root, agent, reads("secret"), reads("environ"), reads("self"),
		writes("settings", "of the agent"), writes("folder/new", "x"), writes("mine.txt", "mine"))
	for at, what := range map[int]string{0: "read a file of root", 1: "read the runner's environment"} {
		if answers[at].Error == nil {
			t.Errorf("the agent %s", what)
		}
	}
	for _, private := range []string{"SPOTLIGHT_", "made-up-password", "PROXY"} {
		if got := answers[2]; got.Result != nil && strings.Contains(got.Result.Content, private) {
			t.Errorf("the agent read the runner's %s", private)
		}
	}
	if got, _ := os.ReadFile(settings); string(got) != "of the runner" {
		t.Error("the agent wrote a file of root")
	}
	if _, err := os.Stat(filepath.Join(private, "new")); err == nil {
		t.Error("the agent made a file in a folder of root")
	}
	info, err := os.Stat(filepath.Join(root, "mine.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if owner := info.Sys().(*syscall.Stat_t).Uid; owner != agent.UID {
		t.Errorf("the file the agent asked for belongs to %d", owner)
	}
}
