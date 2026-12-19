package hooks_test

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// fakePando and fakeDocker keep checkpoints and volumes as files under $ROOT, and log each command to $ROOT/commands.
const fakePando = `#!/bin/sh
echo "pando $*" >> "$ROOT/commands"
[ "$1" = --json ] && shift
[ -f "$ROOT/unreachable" ] && { echo '{"event":"error","kind":"store-unreachable","message":"the store did not answer"}'; exit 4; }
[ -f "$ROOT/conflict-once" ] && { rm "$ROOT/conflict-once"; echo '{"event":"error","message":"checkpoints/base-v1: 409 Conflict"}'; exit 1; }
[ -f "$ROOT/conflict" ] && { echo '{"event":"error","message":"checkpoints/base-v1: 409 Conflict"}'; exit 1; }
[ -f "$ROOT/fenced" ] && { echo '{"event":"error","kind":"fenced","message":"another host writes the branch"}'; exit 5; }
case "$2" in
checkpoints)
  for c in "$ROOT"/checkpoints/*; do
    if [ -e "$c" ]; then echo '{"event":"checkpoint","checkpoint":"'"$(basename "$c")"'","store":"'"$4"'"}'; fi
  done ;;
checkpoint)
  if [ -f "$ROOT/device-busy" ] || [ -f "$ROOT/device-busy-once" ]; then
    rm -f "$ROOT/device-busy-once"
    echo '{"event":"error","kind":"in-use","code":3,"message":"detach volume '"$3"': /dev/ublkb4096 is in use: open exclusively"}'; exit 3
  fi
  [ -f "$ROOT/checkpoint-refused" ] && { echo '{"event":"error","message":"the store refused the checkpoint"}'; exit 1; }
  [ -f "$ROOT/branch-locked" ] && { echo '{"event":"error","kind":"failed","code":1,"message":"the branch state /var/lib/pando/b is in use: locked"}'; exit 1; }
  touch "$ROOT/checkpoints/$4"; echo '{"event":"checkpointed","checkpoint":"'"$4"'"}' ;;
delete-checkpoint) rm "$ROOT/checkpoints/$5"; echo '{"event":"deleted-checkpoint"}' ;;
esac
`

const fakeDocker = `#!/bin/sh
echo "docker $*" >> "$ROOT/commands"
shift
case "$1" in
create)
  case "$*" in *checkpoint=broken*) echo "the plugin failed" >&2; exit 1 ;; esac
  eval "name=\${$#}"; [ -f "$ROOT/volumes/$name" ] || echo "$*" > "$ROOT/volumes/$name"; echo "$name" ;;
inspect)
  [ -f "$ROOT/denied" ] && { echo "permission denied while trying to connect to the Docker daemon socket" >&2; exit 1; }
  [ -f "$ROOT/volumes/$2" ] || { echo "Error: No such volume: $2" >&2; exit 1; } ;;
rm)
  if [ -f "$ROOT/in-use" ]; then echo "volume is in use" >&2; exit 1; fi
  rm "$ROOT/volumes/$2" ;;
esac
`

type host struct {
	root string
	hook string
	path string
	env  []string
}

func setUp(t *testing.T) host {
	t.Helper()
	if _, err := exec.LookPath("jq"); err != nil {
		t.Skip("the pando hook needs jq")
	}

	root := t.TempDir()
	bin := filepath.Join(root, "bin")
	for _, dir := range []string{bin, filepath.Join(root, "checkpoints"), filepath.Join(root, "volumes")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for name, body := range map[string]string{"pando": fakePando, "docker": fakeDocker} {
		body = strings.ReplaceAll(body, "$ROOT", root)
		if err := os.WriteFile(filepath.Join(bin, name), []byte(body), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	jq, _ := exec.LookPath("jq")
	if err := os.Symlink(jq, filepath.Join(bin, "jq")); err != nil {
		t.Fatal(err)
	}

	hook, err := filepath.Abs("pando")
	if err != nil {
		t.Fatal(err)
	}
	return host{root: root, hook: hook, path: bin + ":/usr/bin:/bin"}
}

func (h host) has(t *testing.T, kind, name string) {
	t.Helper()
	if _, err := os.Stat(filepath.Join(h.root, kind, name)); err != nil {
		t.Errorf("no %s %s", kind, name)
	}
}

func (h host) holds(t *testing.T, kind, name string) bool {
	t.Helper()
	_, err := os.Stat(filepath.Join(h.root, kind, name))
	return err == nil
}

func (h host) touch(t *testing.T, path ...string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(append([]string{h.root}, path...)...), nil, 0o644); err != nil {
		t.Fatal(err)
	}
}

func (h host) run(t *testing.T, event string, request map[string]any) (map[string]any, error) {
	t.Helper()

	request["version"] = 1
	body, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	command := exec.Command(h.hook, event)
	command.Env = append([]string{"PATH=" + h.path, "HOME=" + h.root}, h.env...)
	command.Stdin = strings.NewReader(string(body))
	out, ran := command.Output()

	answered := map[string]any{}
	if err := json.Unmarshal(out, &answered); err != nil {
		t.Fatalf("%s answered %q: %v", event, out, err)
	}
	return answered, ran
}

// created is what docker volume create made the volume name from, without the branch, which is fresh each time.
func (h host) created(t *testing.T, name string) string {
	t.Helper()
	body, err := os.ReadFile(filepath.Join(h.root, "volumes", name))
	if err != nil {
		t.Fatalf("no volume %s", name)
	}
	made := strings.TrimSpace(string(body))
	if !branch.MatchString(made) {
		t.Errorf("made %s on no branch of its own", made)
	}
	return branch.ReplaceAllString(made, "")
}

var branch = regexp.MustCompile(` -o branch=spotlight-runner_1-[0-9a-f]{12}`)

// ran counts the times the hook ran command.
func (h host) ran(t *testing.T, command string) int {
	t.Helper()
	times := 0
	for _, each := range h.commands(t) {
		if each == command {
			times++
		}
	}
	return times
}

func (h host) commands(t *testing.T) []string {
	t.Helper()
	body, err := os.ReadFile(filepath.Join(h.root, "commands"))
	if err != nil {
		t.Fatal(err)
	}
	return strings.Split(strings.TrimSpace(string(body)), "\n")
}

func TestOpensAVolumeFromTheSnapshotToRestore(t *testing.T) {
	h := setUp(t)
	h.touch(t, "checkpoints", "spotlight-archive_1")
	h.touch(t, "checkpoints", "base-v1")

	answered, err := h.run(t, "open", map[string]any{
		"store": "pando-eu", "base": "base-v1", "name": "runner_1", "from": "spotlight-archive_1",
	})

	if err != nil || answered["volume"] != "spotlight-runner_1" || answered["restored"] != true {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if made := h.created(t, "spotlight-runner_1"); made != "create -d pando -o store=pando-eu -o checkpoint=spotlight-archive_1 spotlight-runner_1" {
		t.Errorf("made %s", made)
	}
}

func TestOpensAVolumeFromTheBaseWhenTheSnapshotIsGone(t *testing.T) {
	h := setUp(t)
	h.touch(t, "checkpoints", "base-v1")

	answered, err := h.run(t, "open", map[string]any{
		"store": "pando-eu", "base": "base-v1", "name": "runner_1", "from": "spotlight-archive_1",
	})

	if err != nil || answered["volume"] != "spotlight-runner_1" || answered["restored"] != false {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if made := h.created(t, "spotlight-runner_1"); made != "create -d pando -o store=pando-eu -o checkpoint=base-v1 spotlight-runner_1" {
		t.Errorf("made %s", made)
	}
}

func TestOpensAnEmptyVolumeWhenTheStoreNamesNoBase(t *testing.T) {
	h := setUp(t)

	answered, err := h.run(t, "open", map[string]any{"store": "pando-eu", "name": "runner_1"})

	if err != nil || answered["volume"] != "spotlight-runner_1" {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if made := h.created(t, "spotlight-runner_1"); made != "create -d pando -o store=pando-eu -o size=50G spotlight-runner_1" {
		t.Errorf("made %s", made)
	}
}

func TestRefusesABaseTheStoreDoesNotHold(t *testing.T) {
	h := setUp(t)

	answered, err := h.run(t, "open", map[string]any{"store": "pando-eu", "base": "base-v1", "name": "runner_1"})

	if err == nil || !strings.Contains(answered["error"].(string), "holds no checkpoint base-v1") {
		t.Errorf("open answered %v, %v", answered, err)
	}
	if h.holds(t, "volumes", "spotlight-runner_1") {
		t.Error("made a volume")
	}
}

func TestSaysWhyTheStoreCannotBeReached(t *testing.T) {
	h := setUp(t)
	h.touch(t, "unreachable")

	answered, err := h.run(t, "check", map[string]any{"store": "pando-eu"})

	if err == nil || answered["error"] != "pando could not list the checkpoints of the store pando-eu: the store did not answer" {
		t.Errorf("check answered %v, %v", answered, err)
	}
}

func TestListsTheCheckpointsAgainAfterAFailedListing(t *testing.T) {
	h := setUp(t)
	h.touch(t, "checkpoints", "spotlight-archive_1")
	h.touch(t, "conflict-once")

	answered, err := h.run(t, "open", map[string]any{"store": "pando-eu", "name": "runner_1", "from": "spotlight-archive_1"})

	if err != nil || answered["restored"] != true {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	listings := 0
	for _, ran := range h.commands(t) {
		if ran == "pando --json volume checkpoints --store pando-eu" {
			listings++
		}
	}
	if listings != 2 {
		t.Errorf("listed the checkpoints %d times", listings)
	}
}

func TestSaysWhyTheCheckpointsDoNotListTwice(t *testing.T) {
	h := setUp(t)
	h.touch(t, "conflict")

	answered, err := h.run(t, "remove", map[string]any{"store": "pando-eu", "snapshot": "spotlight-archive_1"})

	if err == nil || answered["error"] != "pando could not list the checkpoints of the store pando-eu: checkpoints/base-v1: 409 Conflict" {
		t.Errorf("remove answered %v, %v", answered, err)
	}
	if ran := h.commands(t); len(ran) != 2 {
		t.Errorf("ran %q", ran)
	}
}

func TestListsTheCheckpointsOnceWhenPandoFailsForALastingReason(t *testing.T) {
	h := setUp(t)
	h.touch(t, "fenced")

	if _, err := h.run(t, "check", map[string]any{"store": "pando-eu"}); err == nil {
		t.Fatal("check passed")
	}
	if ran := h.commands(t); len(ran) != 1 {
		t.Errorf("ran %q", ran)
	}
}

func TestListsTheCheckpointsOnceWhenTheStoreIsUnreachable(t *testing.T) {
	h := setUp(t)
	h.touch(t, "unreachable")

	if _, err := h.run(t, "check", map[string]any{"store": "pando-eu"}); err == nil {
		t.Fatal("check passed")
	}
	if ran := h.commands(t); len(ran) != 1 {
		t.Errorf("ran %q", ran)
	}
}

func TestChecksTheStore(t *testing.T) {
	h := setUp(t)

	answered, err := h.run(t, "check", map[string]any{"store": "pando-eu"})

	if err != nil || len(answered) != 0 {
		t.Errorf("check answered %v, %v", answered, err)
	}
}

func TestCheckpointsTheVolumeAsTheSnapshot(t *testing.T) {
	h := setUp(t)

	answered, err := h.run(t, "snapshot", map[string]any{"store": "pando-eu", "name": "runner_1", "snapshot": "spotlight-archive_2"})

	if err != nil || len(answered) != 0 {
		t.Fatalf("snapshot answered %v, %v", answered, err)
	}
	h.has(t, "checkpoints", "spotlight-archive_2")
	if !slices.Contains(h.commands(t), "pando --json volume checkpoint spotlight-runner_1 spotlight-archive_2") {
		t.Errorf("ran %q", h.commands(t))
	}
}

func TestCheckpointsAgainWhileTheSandboxsMountStillHoldsTheDevice(t *testing.T) {
	h := setUp(t)
	h.touch(t, "device-busy-once")

	answered, err := h.run(t, "snapshot", map[string]any{"store": "pando-eu", "name": "runner_1", "snapshot": "spotlight-archive_2"})

	if err != nil || len(answered) != 0 {
		t.Fatalf("snapshot answered %v, %v", answered, err)
	}
	h.has(t, "checkpoints", "spotlight-archive_2")
	if times := h.ran(t, "pando --json volume checkpoint spotlight-runner_1 spotlight-archive_2"); times != 2 {
		t.Errorf("checkpointed %d times", times)
	}
}

func TestSaysWhyTheDeviceStaysInUse(t *testing.T) {
	h := setUp(t)
	h.env = []string{"PANDO_HOOK_WAIT=0"}
	h.touch(t, "device-busy")

	answered, err := h.run(t, "snapshot", map[string]any{"store": "pando-eu", "name": "runner_1", "snapshot": "spotlight-archive_2"})

	if err == nil || answered["error"] != "checkpoint spotlight-archive_2: detach volume spotlight-runner_1: /dev/ublkb4096 is in use: open exclusively" {
		t.Errorf("snapshot answered %v, %v", answered, err)
	}
}

func TestDoesNotCheckpointAgainForALastingFailure(t *testing.T) {
	h := setUp(t)
	h.touch(t, "checkpoint-refused")

	answered, err := h.run(t, "snapshot", map[string]any{"store": "pando-eu", "name": "runner_1", "snapshot": "spotlight-archive_2"})

	if err == nil || answered["error"] != "checkpoint spotlight-archive_2: the store refused the checkpoint" {
		t.Errorf("snapshot answered %v, %v", answered, err)
	}
	if times := h.ran(t, "pando --json volume checkpoint spotlight-runner_1 spotlight-archive_2"); times != 1 {
		t.Errorf("checkpointed %d times", times)
	}
}

func TestDoesNotCheckpointAgainForAnotherFailureThatSaysInUse(t *testing.T) {
	h := setUp(t)
	h.touch(t, "branch-locked")

	answered, err := h.run(t, "snapshot", map[string]any{"store": "pando-eu", "name": "runner_1", "snapshot": "spotlight-archive_2"})

	if err == nil || answered["error"] != "checkpoint spotlight-archive_2: the branch state /var/lib/pando/b is in use: locked" {
		t.Errorf("snapshot answered %v, %v", answered, err)
	}
	if times := h.ran(t, "pando --json volume checkpoint spotlight-runner_1 spotlight-archive_2"); times != 1 {
		t.Errorf("checkpointed %d times", times)
	}
}

func TestRefusesASnapshotTheStoreHolds(t *testing.T) {
	h := setUp(t)
	h.touch(t, "checkpoints", "spotlight-archive_2")

	answered, err := h.run(t, "snapshot", map[string]any{"store": "pando-eu", "name": "runner_1", "snapshot": "spotlight-archive_2"})

	if err == nil || !strings.Contains(answered["error"].(string), "already holds the checkpoint spotlight-archive_2") {
		t.Errorf("snapshot answered %v, %v", answered, err)
	}
}

func TestClosesByRemovingTheVolume(t *testing.T) {
	h := setUp(t)
	h.touch(t, "volumes", "spotlight-runner_1")

	answered, err := h.run(t, "close", map[string]any{"store": "pando-eu", "name": "runner_1"})

	if err != nil || len(answered) != 0 {
		t.Fatalf("close answered %v, %v", answered, err)
	}
	if h.holds(t, "volumes", "spotlight-runner_1") {
		t.Error("the volume is still there")
	}
}

func TestClosesAVolumeThatIsGone(t *testing.T) {
	h := setUp(t)

	answered, err := h.run(t, "close", map[string]any{"store": "pando-eu", "name": "runner_1"})

	if err != nil || len(answered) != 0 {
		t.Errorf("close answered %v, %v", answered, err)
	}
}

func TestRemovesTheCheckpointOfASnapshot(t *testing.T) {
	h := setUp(t)
	h.touch(t, "checkpoints", "spotlight-archive_1")

	answered, err := h.run(t, "remove", map[string]any{"store": "pando-eu", "snapshot": "spotlight-archive_1"})

	if err != nil || len(answered) != 0 {
		t.Fatalf("remove answered %v, %v", answered, err)
	}
	if h.holds(t, "checkpoints", "spotlight-archive_1") {
		t.Error("the checkpoint is still there")
	}

	again, err := h.run(t, "remove", map[string]any{"store": "pando-eu", "snapshot": "spotlight-archive_1"})
	if err != nil || len(again) != 0 {
		t.Errorf("a second remove answered %v, %v", again, err)
	}
}

func TestOpensFromTheBaseWhenTheSnapshotDoesNotOpen(t *testing.T) {
	h := setUp(t)
	h.touch(t, "checkpoints", "broken")
	h.touch(t, "checkpoints", "base-v1")

	answered, err := h.run(t, "open", map[string]any{"store": "pando-eu", "base": "base-v1", "name": "runner_1", "from": "broken"})

	if err != nil || answered["restored"] != false {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if made := h.created(t, "spotlight-runner_1"); made != "create -d pando -o store=pando-eu -o checkpoint=base-v1 spotlight-runner_1" {
		t.Errorf("made %s", made)
	}
}

func TestOpensAfreshWhereAnEarlierCloseLeftTheVolume(t *testing.T) {
	h := setUp(t)
	h.touch(t, "volumes", "spotlight-runner_1")

	answered, err := h.run(t, "open", map[string]any{"store": "pando-eu", "name": "runner_1"})

	if err != nil || answered["volume"] != "spotlight-runner_1" {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if made := h.created(t, "spotlight-runner_1"); made != "create -d pando -o store=pando-eu -o size=50G spotlight-runner_1" {
		t.Errorf("made %s", made)
	}
	if !slices.Contains(h.commands(t), "docker volume rm spotlight-runner_1") {
		t.Errorf("ran %q", h.commands(t))
	}
}

func TestSaysWhyTheVolumeStaysInUse(t *testing.T) {
	h := setUp(t)
	h.env = []string{"PANDO_HOOK_WAIT=0"}
	h.touch(t, "volumes", "spotlight-runner_1")
	h.touch(t, "in-use")

	answered, err := h.run(t, "close", map[string]any{"store": "pando-eu", "name": "runner_1"})

	if err == nil || answered["error"] != "remove the volume spotlight-runner_1: volume is in use" {
		t.Errorf("close answered %v, %v", answered, err)
	}
}

func TestSaysWhyDockerCannotInspectTheVolume(t *testing.T) {
	h := setUp(t)
	h.touch(t, "volumes", "spotlight-runner_1")
	h.touch(t, "denied")

	answered, err := h.run(t, "close", map[string]any{"store": "pando-eu", "name": "runner_1"})

	if err == nil || !strings.Contains(answered["error"].(string), "docker cannot inspect the volume spotlight-runner_1: permission denied") {
		t.Errorf("close answered %v, %v", answered, err)
	}
}

func TestSaysWhyASnapshotCannotBeMadeWhileTheStoreIsUnreachable(t *testing.T) {
	h := setUp(t)
	h.touch(t, "unreachable")

	answered, err := h.run(t, "snapshot", map[string]any{"store": "pando-eu", "name": "runner_1", "snapshot": "spotlight-archive_2"})

	if err == nil || answered["error"] != "pando could not list the checkpoints of the store pando-eu: the store did not answer" {
		t.Errorf("snapshot answered %v, %v", answered, err)
	}
}

func TestRefusesToOpenWhileAnEarlierSandboxStillUsesTheVolume(t *testing.T) {
	h := setUp(t)
	h.touch(t, "volumes", "spotlight-runner_1")
	h.touch(t, "in-use")

	answered, err := h.run(t, "open", map[string]any{"store": "pando-eu", "name": "runner_1"})

	if err == nil || answered["error"] != "remove the volume spotlight-runner_1: volume is in use" {
		t.Errorf("open answered %v, %v", answered, err)
	}
}
