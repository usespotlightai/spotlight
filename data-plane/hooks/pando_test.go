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
// Like pando --json volume, fakePando prints an error as an event on stdout and as "Error: <message>" on stderr.
const fakePando = `#!/bin/sh
echo "pando $*" >> "$ROOT/commands"
failed() {
  echo '{"event":"error","kind":"'"$2"'","code":'"$1"',"message":"'"$3"'"}'
  echo "Error: $3" >&2
  exit "$1"
}
[ "$1" = --json ] && shift
[ -f "$ROOT/crash" ] && { echo "Error: invalid value for '--store'" >&2; exit 2; }
[ -f "$ROOT/unreachable" ] && failed 4 store-unreachable "the store did not answer"
[ -f "$ROOT/conflict-once" ] && { rm "$ROOT/conflict-once"; failed 1 failed "checkpoints/base-v1: 409 Conflict"; }
[ -f "$ROOT/conflict" ] && failed 1 failed "checkpoints/base-v1: 409 Conflict"
[ -f "$ROOT/fenced" ] && failed 5 fenced "another host writes the branch"
case "$2" in
checkpoints)
  for c in "$ROOT"/checkpoints/*; do
    if [ -e "$c" ]; then echo '{"event":"checkpoint","checkpoint":"'"$(basename "$c")"'","store":"'"$4"'"}'; fi
  done ;;
checkpoint)
  if [ -f "$ROOT/structured-conflict" ]; then
    echo '{"event":"error","kind":"failed","code":1,"reason":"checkpoint-exists","message":"Name taken"}'
    exit 1
  fi
  if [ -f "$ROOT/device-busy" ] || [ -f "$ROOT/device-busy-once" ]; then
    rm -f "$ROOT/device-busy-once"
    failed 3 in-use "detach volume $3: /dev/ublkb4096 is in use: open exclusively"
  fi
  [ -f "$ROOT/checkpoint-refused" ] && failed 1 failed "the store refused the checkpoint"
  [ -f "$ROOT/branch-locked" ] && failed 1 failed "the branch state /var/lib/pando/b is in use: locked"
  [ -f "$ROOT/checkpoints/$4" ] && failed 1 failed "checkpoint $4 already exists"
  touch "$ROOT/checkpoints/$4"; echo '{"event":"checkpointed","checkpoint":"'"$4"'"}' ;;
delete-checkpoint) rm -f "$ROOT/checkpoints/$5"; echo '{"checkpoint":"'"$5"'","event":"deleted-checkpoint","store":"'"$4"'"}' ;;
esac
`

const fakeDocker = `#!/bin/sh
echo "docker $*" >> "$ROOT/commands"
shift
case "$1" in
create)
  eval "name=\${$#}"
  for arg; do
    case "$arg" in
    checkpoint=missing) echo "VolumeDriver.Create: [pando:checkpoint-not-found] Source unavailable" >&2; exit 1 ;;
    checkpoint=broken) echo "the plugin failed" >&2; exit 1 ;;
    checkpoint=flaky)
      [ -f "$ROOT/flaky-failed" ] || { touch "$ROOT/flaky-failed"; echo "the plugin timed out" >&2; exit 1; } ;;
    checkpoint=*)
      checkpoint=${arg#checkpoint=}
      [ -f "$ROOT/checkpoints/$checkpoint" ] ||
        { echo "Error response from daemon: create $name: VolumeDriver.Create: no checkpoint $checkpoint" >&2; exit 1; } ;;
    esac
  done
  [ -f "$ROOT/volumes/$name" ] || echo "$*" > "$ROOT/volumes/$name"; echo "$name" ;;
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

// creates counts the times the hook created a volume from checkpoint.
func (h host) creates(t *testing.T, checkpoint string) int {
	t.Helper()
	times := 0
	for _, each := range h.commands(t) {
		if strings.HasPrefix(each, "docker volume create ") && strings.Contains(each, " -o checkpoint="+checkpoint+" ") {
			times++
		}
	}
	return times
}

// lists counts the times the hook listed the checkpoints of the store pando-eu.
func (h host) lists(t *testing.T) int {
	t.Helper()
	return h.ran(t, "pando --json volume checkpoints --store pando-eu")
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
	if h.lists(t) != 0 {
		t.Errorf("listed the checkpoints: %q", h.commands(t))
	}
	if tries := h.creates(t, "spotlight-archive_1"); tries != 1 {
		t.Errorf("opened the snapshot %d times", tries)
	}
}

func TestOpensWithoutListingTheCheckpoints(t *testing.T) {
	h := setUp(t)
	h.touch(t, "checkpoints", "spotlight-archive_1")
	h.touch(t, "checkpoints", "base-v1")

	answered, err := h.run(t, "open", map[string]any{
		"store": "pando-eu", "base": "base-v1", "name": "runner_1", "from": "spotlight-archive_1",
	})

	if err != nil || answered["restored"] != true {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if h.lists(t) != 0 {
		t.Errorf("listed the checkpoints: %q", h.commands(t))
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

	if err == nil || answered["error"] != "Base checkpoint base-v1 not found in store pando-eu. Check the pool or trust configuration." {
		t.Errorf("open answered %v, %v", answered, err)
	}
	if h.holds(t, "volumes", "spotlight-runner_1") {
		t.Error("made a volume")
	}
	if h.lists(t) != 0 {
		t.Errorf("listed the checkpoints: %q", h.commands(t))
	}
}

func TestRefusesABaseTheStoreDoesNotHoldWhenTheSnapshotIsGoneToo(t *testing.T) {
	h := setUp(t)

	answered, err := h.run(t, "open", map[string]any{
		"store": "pando-eu", "base": "base-v1", "name": "runner_1", "from": "spotlight-archive_1",
	})

	if err == nil || answered["error"] != "Base checkpoint base-v1 not found in store pando-eu. Check the pool or trust configuration." {
		t.Errorf("open answered %v, %v", answered, err)
	}
}

func TestSaysWhyTheBaseDoesNotOpen(t *testing.T) {
	h := setUp(t)
	h.touch(t, "checkpoints", "broken")

	answered, err := h.run(t, "open", map[string]any{"store": "pando-eu", "base": "broken", "name": "runner_1"})

	if err == nil || answered["error"] != "Couldn’t open spotlight-runner_1 from broken: the plugin failed" {
		t.Errorf("open answered %v, %v", answered, err)
	}
}

func TestSaysWhyTheStoreCannotBeReached(t *testing.T) {
	h := setUp(t)
	h.touch(t, "unreachable")

	answered, err := h.run(t, "check", map[string]any{"store": "pando-eu"})

	if err == nil || answered["error"] != "Couldn’t list checkpoints in store pando-eu: the store did not answer" {
		t.Errorf("check answered %v, %v", answered, err)
	}
}

func TestListsTheCheckpointsAgainAfterAFailedListing(t *testing.T) {
	h := setUp(t)
	h.touch(t, "conflict-once")

	answered, err := h.run(t, "check", map[string]any{"store": "pando-eu"})

	if err != nil || len(answered) != 0 {
		t.Fatalf("check answered %v, %v", answered, err)
	}
	if listings := h.lists(t); listings != 2 {
		t.Errorf("listed the checkpoints %d times", listings)
	}
}

func TestSaysWhyTheCheckpointsDoNotListTwice(t *testing.T) {
	h := setUp(t)
	h.touch(t, "conflict")

	answered, err := h.run(t, "check", map[string]any{"store": "pando-eu"})

	if err == nil || answered["error"] != "Couldn’t list checkpoints in store pando-eu: checkpoints/base-v1: 409 Conflict" {
		t.Errorf("check answered %v, %v", answered, err)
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

func TestSaysWhyPandoFailsWithNoErrorEvent(t *testing.T) {
	h := setUp(t)
	h.touch(t, "crash")

	answered, err := h.run(t, "check", map[string]any{"store": "pando-eu"})

	if err == nil || answered["error"] != "Couldn’t list checkpoints in store pando-eu: invalid value for '--store'" {
		t.Errorf("check answered %v, %v", answered, err)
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
	if ran := h.commands(t); !slices.Equal(ran, []string{"pando --json volume checkpoint spotlight-runner_1 spotlight-archive_2"}) {
		t.Errorf("ran %q", ran)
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

	if err == nil || answered["error"] != "Couldn’t create checkpoint spotlight-archive_2: detach volume spotlight-runner_1: /dev/ublkb4096 is in use: open exclusively" {
		t.Errorf("snapshot answered %v, %v", answered, err)
	}
}

func TestDoesNotCheckpointAgainForALastingFailure(t *testing.T) {
	h := setUp(t)
	h.touch(t, "checkpoint-refused")

	answered, err := h.run(t, "snapshot", map[string]any{"store": "pando-eu", "name": "runner_1", "snapshot": "spotlight-archive_2"})

	if err == nil || answered["error"] != "Couldn’t create checkpoint spotlight-archive_2: the store refused the checkpoint" {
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

	if err == nil || answered["error"] != "Couldn’t create checkpoint spotlight-archive_2: the branch state /var/lib/pando/b is in use: locked" {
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

	if err == nil || answered["error"] != "Checkpoint spotlight-archive_2 already exists in store pando-eu." {
		t.Errorf("snapshot answered %v, %v", answered, err)
	}
	if ran := h.commands(t); !slices.Equal(ran, []string{"pando --json volume checkpoint spotlight-runner_1 spotlight-archive_2"}) {
		t.Errorf("ran %q", ran)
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
	if h.lists(t) != 0 {
		t.Errorf("listed the checkpoints: %q", h.commands(t))
	}
}

func TestRemovesACheckpointTheStoreDoesNotHold(t *testing.T) {
	h := setUp(t)

	answered, err := h.run(t, "remove", map[string]any{"store": "pando-eu", "snapshot": "spotlight-archive_1"})

	if err != nil || len(answered) != 0 {
		t.Errorf("remove answered %v, %v", answered, err)
	}
	if ran := h.commands(t); !slices.Equal(ran, []string{"pando --json volume delete-checkpoint --store pando-eu spotlight-archive_1"}) {
		t.Errorf("ran %q", ran)
	}
}

func TestSaysWhyTheCheckpointDoesNotDelete(t *testing.T) {
	h := setUp(t)
	h.touch(t, "unreachable")

	answered, err := h.run(t, "remove", map[string]any{"store": "pando-eu", "snapshot": "spotlight-archive_1"})

	if err == nil || answered["error"] != "Couldn’t delete checkpoint spotlight-archive_1: the store did not answer" {
		t.Errorf("remove answered %v, %v", answered, err)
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
	if tries := h.creates(t, "broken"); tries != 2 {
		t.Errorf("opened the snapshot %d times", tries)
	}
}

func TestOpensFromTheSnapshotWhenItOpensTheSecondTime(t *testing.T) {
	h := setUp(t)
	h.touch(t, "checkpoints", "base-v1")

	answered, err := h.run(t, "open", map[string]any{"store": "pando-eu", "base": "base-v1", "name": "runner_1", "from": "flaky"})

	if err != nil || answered["restored"] != true {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if made := h.created(t, "spotlight-runner_1"); made != "create -d pando -o store=pando-eu -o checkpoint=flaky spotlight-runner_1" {
		t.Errorf("made %s", made)
	}
	if tries := h.creates(t, "flaky"); tries != 2 {
		t.Errorf("opened the snapshot %d times", tries)
	}
}

func TestSaysWhyTheSnapshotDidNotOpenWhenTheBaseDoesNotEither(t *testing.T) {
	h := setUp(t)
	h.touch(t, "checkpoints", "broken")

	answered, err := h.run(t, "open", map[string]any{"store": "pando-eu", "base": "base-v1", "name": "runner_1", "from": "broken"})

	if err == nil || answered["error"] != "Base checkpoint base-v1 not found in store pando-eu. Check the pool or trust configuration. Couldn’t open snapshot broken: the plugin failed" {
		t.Errorf("open answered %v, %v", answered, err)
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

	if err == nil || answered["error"] != "Couldn’t remove volume spotlight-runner_1: volume is in use" {
		t.Errorf("close answered %v, %v", answered, err)
	}
}

func TestSaysWhyDockerCannotInspectTheVolume(t *testing.T) {
	h := setUp(t)
	h.touch(t, "volumes", "spotlight-runner_1")
	h.touch(t, "denied")

	answered, err := h.run(t, "close", map[string]any{"store": "pando-eu", "name": "runner_1"})

	if err == nil || !strings.Contains(answered["error"].(string), "Docker couldn’t inspect volume spotlight-runner_1: permission denied") {
		t.Errorf("close answered %v, %v", answered, err)
	}
}

func TestSaysWhyASnapshotCannotBeMadeWhileTheStoreIsUnreachable(t *testing.T) {
	h := setUp(t)
	h.touch(t, "unreachable")

	answered, err := h.run(t, "snapshot", map[string]any{"store": "pando-eu", "name": "runner_1", "snapshot": "spotlight-archive_2"})

	if err == nil || answered["error"] != "Couldn’t create checkpoint spotlight-archive_2: the store did not answer" {
		t.Errorf("snapshot answered %v, %v", answered, err)
	}
}

func TestRefusesToOpenWhileAnEarlierSandboxStillUsesTheVolume(t *testing.T) {
	h := setUp(t)
	h.touch(t, "volumes", "spotlight-runner_1")
	h.touch(t, "in-use")

	answered, err := h.run(t, "open", map[string]any{"store": "pando-eu", "name": "runner_1"})

	if err == nil || answered["error"] != "Couldn’t remove volume spotlight-runner_1: volume is in use" {
		t.Errorf("open answered %v, %v", answered, err)
	}
}

func TestCheckpointIdentifiersDoNotDependOnWording(t *testing.T) {
	h := setUp(t)
	answer, err := h.run(t, "open", map[string]any{"store": "pando-eu", "name": "runner_1", "from": "missing", "base": "missing"})
	if err == nil || answer["error"] != "Base checkpoint missing not found in store pando-eu. Check the pool or trust configuration." || h.creates(t, "missing") != 2 {
		t.Fatalf("open answered %v, %v, commands %q", answer, err, h.commands(t))
	}
	h.touch(t, "structured-conflict")
	answer, err = h.run(t, "snapshot", map[string]any{"store": "pando-eu", "name": "runner_1", "snapshot": "archive"})
	if err == nil || answer["error"] != "Checkpoint archive already exists in store pando-eu." {
		t.Fatalf("snapshot answered %v, %v", answer, err)
	}
}
