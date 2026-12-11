package hooks_test

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// fakeOras keeps tags as files under $ROOT/tags, and fakeRegistryDocker keeps volumes under $ROOT/volumes. Both log
// each command to $ROOT/commands.
const fakeOras = `#!/bin/sh
echo "oras $*" >> "$ROOT/commands"
eval "last=\${$#}"
[ -f "$ROOT/unreachable" ] && { echo 'Error: Get "https://registry.test/v2/": dial tcp: connection refused' >&2; exit 1; }
tag=${last##*:}
case "$1 $2" in
"manifest fetch")
  [ -f "$ROOT/tags/$tag" ] || { echo "Error response from registry: failed to find \"$last\": $last: not found" >&2; exit 1; }
  if [ "$tag" = image ]; then
    echo '{"mediaType":"application/vnd.oci.image.manifest.v1+json","layers":[{"mediaType":"application/vnd.oci.image.layer.v1.tar+gzip","digest":"sha256:image"}]}'
  else
    echo '{"artifactType":"application/vnd.usespotlight.working-copy.v1","layers":[{"mediaType":"application/vnd.usespotlight.working-copy.layer.v1.tar+gzip","digest":"sha256:'"$tag"'"}]}'
  fi ;;
"manifest delete") rm "$ROOT/tags/$tag" ;;
"blob fetch")
  [ "$tag" = broken ] && { echo "Error: failed to copy: unexpected EOF" >&2; exit 1; }
  shift 2; while [ "$1" != --output ]; do shift; done
  cp "$ROOT/tags/$tag" "$2" ;;
push*)
  eval "ref=\${$(($# - 1))}"
  cp "${last%%:*}" "$ROOT/tags/${ref##*:}" ;;
esac
`

const fakeRegistryDocker = `#!/bin/sh
echo "docker $*" >> "$ROOT/commands"
case "$1 $2" in
"image inspect") [ -f "$ROOT/image" ] || exit 1 ;;
"pull "*) touch "$ROOT/image" ;;
"volume create") echo "$3" > "$ROOT/volumes/$3"; echo "$3" ;;
"volume inspect") [ -f "$ROOT/volumes/$3" ] || { echo "Error: No such volume: $3" >&2; exit 1; } ;;
"volume rm")
  [ -f "$ROOT/in-use" ] && { echo "volume is in use" >&2; exit 1; }
  rm "$ROOT/volumes/$3" ;;
"run --rm")
  case "$*" in
  *" -czf "*) echo packed ;;
  *" -xzf "*) cat > "$ROOT/unpacked"; [ -f "$ROOT/corrupt" ] && { echo "tar: invalid magic" >&2; exit 1; } ;;
  esac ;;
esac
exit 0
`

type registryHost struct {
	root string
	hook string
	path string
	tmp  string
}

func setUpRegistry(t *testing.T) registryHost {
	t.Helper()
	if _, err := exec.LookPath("jq"); err != nil {
		t.Skip("the registry hook needs jq")
	}

	root := t.TempDir()
	bin := filepath.Join(root, "bin")
	tmp := filepath.Join(root, "tmp")
	stores := filepath.Join(root, ".spotlight", "working-copy-stores")
	for _, dir := range []string{bin, tmp, stores, filepath.Join(root, "tags"), filepath.Join(root, "volumes")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for name, body := range map[string]string{"oras": fakeOras, "docker": fakeRegistryDocker} {
		body = strings.ReplaceAll(body, "$ROOT", root)
		if err := os.WriteFile(filepath.Join(bin, name), []byte(body), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	jq, _ := exec.LookPath("jq")
	if err := os.Symlink(jq, filepath.Join(bin, "jq")); err != nil {
		t.Fatal(err)
	}
	settings := "REGISTRY_HOOK_REPOSITORY=registry.test/acme/working-copies\nREGISTRY_HOOK_TMP=" + tmp + "\nREGISTRY_HOOK_WAIT=0\n"
	if err := os.WriteFile(filepath.Join(stores, "registry-eu.env"), []byte(settings), 0o644); err != nil {
		t.Fatal(err)
	}

	hook, err := filepath.Abs("registry")
	if err != nil {
		t.Fatal(err)
	}
	return registryHost{root: root, hook: hook, path: bin + ":/usr/bin:/bin", tmp: tmp}
}

func (h registryHost) touch(t *testing.T, path ...string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(append([]string{h.root}, path...)...), []byte(path[len(path)-1]), 0o644); err != nil {
		t.Fatal(err)
	}
}

func (h registryHost) holds(kind, name string) bool {
	_, err := os.Stat(filepath.Join(h.root, kind, name))
	return err == nil
}

func (h registryHost) read(t *testing.T, path ...string) string {
	t.Helper()
	body, err := os.ReadFile(filepath.Join(append([]string{h.root}, path...)...))
	if err != nil {
		t.Fatal(err)
	}
	return string(body)
}

func (h registryHost) commands(t *testing.T) []string {
	t.Helper()
	return strings.Split(strings.TrimSpace(h.read(t, "commands")), "\n")
}

func (h registryHost) run(t *testing.T, event string, request map[string]any) (map[string]any, error) {
	t.Helper()

	request["version"] = 1
	body, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	command := exec.Command(h.hook, event)
	command.Env = []string{"PATH=" + h.path, "HOME=" + h.root}
	command.Stdin = strings.NewReader(string(body))
	out, ran := command.Output()

	answered := map[string]any{}
	if err := json.Unmarshal(out, &answered); err != nil {
		t.Fatalf("%s answered %q: %v", event, out, err)
	}
	left, err := os.ReadDir(h.tmp)
	if err != nil {
		t.Fatal(err)
	}
	if len(left) > 0 {
		t.Errorf("%s left %d entries in the hook's directory", event, len(left))
	}
	return answered, ran
}

func TestRegistryOpensAVolumeFromTheSnapshotToRestore(t *testing.T) {
	h := setUpRegistry(t)
	h.touch(t, "tags", "spotlight-archive_1")
	h.touch(t, "tags", "base-v1")

	answered, err := h.run(t, "open", map[string]any{
		"store": "registry-eu", "base": "base-v1", "name": "runner_1", "from": "spotlight-archive_1",
	})

	if err != nil || answered["volume"] != "spotlight-runner_1" || answered["restored"] != true {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if !h.holds("volumes", "spotlight-runner_1") || h.read(t, "unpacked") != "spotlight-archive_1" {
		t.Errorf("unpacked %q", h.read(t, "unpacked"))
	}
	if !slices.Contains(h.commands(t), "docker pull -q alpine:3.21@sha256:bc21487101ae47172509130ee1092cc273a831968d64b617776d1f69c81e42ab") {
		t.Errorf("did not pull the tar image: %q", h.commands(t))
	}
}

func TestRegistryOpensFromTheBaseWhenTheSnapshotIsGone(t *testing.T) {
	h := setUpRegistry(t)
	h.touch(t, "tags", "base-v1")

	answered, err := h.run(t, "open", map[string]any{
		"store": "registry-eu", "base": "base-v1", "name": "runner_1", "from": "spotlight-archive_1",
	})

	if err != nil || answered["volume"] != "spotlight-runner_1" || answered["restored"] != false {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if h.read(t, "unpacked") != "base-v1" {
		t.Errorf("unpacked %q", h.read(t, "unpacked"))
	}
}

func TestRegistryFailsToOpenWhenTheSnapshotDoesNotDownload(t *testing.T) {
	h := setUpRegistry(t)
	h.touch(t, "tags", "broken")
	h.touch(t, "tags", "base-v1")

	answered, err := h.run(t, "open", map[string]any{"store": "registry-eu", "base": "base-v1", "name": "runner_1", "from": "broken"})

	if err == nil || answered["error"] != "download registry.test/acme/working-copies:broken: Error: failed to copy: unexpected EOF" {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if h.holds("volumes", "spotlight-runner_1") {
		t.Error("made a volume")
	}
}

func TestRegistryOpensFromTheBaseWhenTheSnapshotIsNoWorkingCopy(t *testing.T) {
	h := setUpRegistry(t)
	h.touch(t, "tags", "image")
	h.touch(t, "tags", "base-v1")

	answered, err := h.run(t, "open", map[string]any{"store": "registry-eu", "base": "base-v1", "name": "runner_1", "from": "image"})

	if err != nil || answered["restored"] != false || h.read(t, "unpacked") != "base-v1" {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if slices.ContainsFunc(h.commands(t), func(c string) bool { return strings.Contains(c, "sha256:image") }) {
		t.Errorf("downloaded the image: %q", h.commands(t))
	}
}

func TestRegistryRemovesTheVolumeOfASnapshotThatDoesNotUnpack(t *testing.T) {
	h := setUpRegistry(t)
	h.touch(t, "tags", "spotlight-archive_1")
	h.touch(t, "corrupt")

	answered, err := h.run(t, "open", map[string]any{"store": "registry-eu", "name": "runner_1", "from": "spotlight-archive_1"})

	if err != nil || answered["restored"] != false {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if !slices.Contains(h.commands(t), "docker volume rm spotlight-runner_1") {
		t.Errorf("kept the half-unpacked volume: %q", h.commands(t))
	}
	if h.read(t, "volumes", "spotlight-runner_1") != "spotlight-runner_1\n" {
		t.Error("opened no empty volume after the snapshot failed")
	}
}

func TestRegistryOpensAnEmptyVolumeWhenTheStoreNamesNoBase(t *testing.T) {
	h := setUpRegistry(t)

	answered, err := h.run(t, "open", map[string]any{"store": "registry-eu", "name": "runner_1"})

	if err != nil || answered["volume"] != "spotlight-runner_1" || answered["restored"] != false {
		t.Fatalf("open answered %v, %v", answered, err)
	}
	if h.holds("", "unpacked") {
		t.Error("unpacked into an empty volume")
	}
}

func TestRegistryRefusesABaseTheRepositoryDoesNotHold(t *testing.T) {
	h := setUpRegistry(t)

	answered, err := h.run(t, "open", map[string]any{"store": "registry-eu", "base": "base-v1", "name": "runner_1"})

	if err == nil || answered["error"] != "the repository registry.test/acme/working-copies holds no snapshot base-v1, the base the pool or trust names" {
		t.Errorf("open answered %v, %v", answered, err)
	}
	if h.holds("volumes", "spotlight-runner_1") {
		t.Error("made a volume")
	}
}

func TestRegistryRefusesToOpenWhileAnEarlierSandboxStillUsesTheVolume(t *testing.T) {
	h := setUpRegistry(t)
	h.touch(t, "volumes", "spotlight-runner_1")
	h.touch(t, "in-use")

	answered, err := h.run(t, "open", map[string]any{"store": "registry-eu", "name": "runner_1"})

	if err == nil || answered["error"] != "remove the volume spotlight-runner_1: volume is in use" {
		t.Errorf("open answered %v, %v", answered, err)
	}
}

func TestRegistryPushesTheVolumeAsTheSnapshot(t *testing.T) {
	h := setUpRegistry(t)
	h.touch(t, "volumes", "spotlight-runner_1")

	answered, err := h.run(t, "snapshot", map[string]any{"store": "registry-eu", "name": "runner_1", "snapshot": "spotlight-archive_2"})

	if err != nil || len(answered) != 0 {
		t.Fatalf("snapshot answered %v, %v", answered, err)
	}
	if h.read(t, "tags", "spotlight-archive_2") != "packed\n" {
		t.Errorf("pushed %q", h.read(t, "tags", "spotlight-archive_2"))
	}
	push := "oras push --artifact-type application/vnd.usespotlight.working-copy.v1 " +
		"--annotation com.usespotlight.snapshot=spotlight-archive_2 registry.test/acme/working-copies:spotlight-archive_2 " +
		"workspace.tar.gz:application/vnd.usespotlight.working-copy.layer.v1.tar+gzip"
	if !slices.Contains(h.commands(t), push) {
		t.Errorf("ran %q", h.commands(t))
	}
}

func TestRegistryRefusesASnapshotTheRepositoryHolds(t *testing.T) {
	h := setUpRegistry(t)
	h.touch(t, "volumes", "spotlight-runner_1")
	h.touch(t, "tags", "spotlight-archive_2")

	answered, err := h.run(t, "snapshot", map[string]any{"store": "registry-eu", "name": "runner_1", "snapshot": "spotlight-archive_2"})

	if err == nil || answered["error"] != "the repository registry.test/acme/working-copies already holds the snapshot spotlight-archive_2" {
		t.Errorf("snapshot answered %v, %v", answered, err)
	}
}

func TestRegistryRefusesASnapshotOfNoVolume(t *testing.T) {
	h := setUpRegistry(t)

	answered, err := h.run(t, "snapshot", map[string]any{"store": "registry-eu", "name": "runner_1", "snapshot": "spotlight-archive_2"})

	if err == nil || answered["error"] != "there is no volume spotlight-runner_1 to snapshot" {
		t.Errorf("snapshot answered %v, %v", answered, err)
	}
}

func TestRegistrySaysWhyTheRegistryDoesNotAnswer(t *testing.T) {
	h := setUpRegistry(t)
	h.touch(t, "unreachable")

	for _, event := range []string{"check", "open", "snapshot", "remove"} {
		answered, err := h.run(t, event, map[string]any{
			"store": "registry-eu", "name": "runner_1", "from": "spotlight-archive_1", "snapshot": "spotlight-archive_2",
		})

		want := `the registry does not answer for registry.test/acme/working-copies: Error: Get "https://registry.test/v2/": dial tcp: connection refused`
		if err == nil || answered["error"] != want {
			t.Errorf("%s answered %v, %v", event, answered, err)
		}
	}
}

func TestRegistryChecksTheRepositoryAndPullsTheTarImage(t *testing.T) {
	h := setUpRegistry(t)

	answered, err := h.run(t, "check", map[string]any{"store": "registry-eu"})

	if err != nil || len(answered) != 0 {
		t.Errorf("check answered %v, %v", answered, err)
	}
	if !h.holds("", "image") {
		t.Error("did not pull the tar image")
	}
}

func TestRegistrySaysWhichSettingsAreMissing(t *testing.T) {
	h := setUpRegistry(t)

	answered, err := h.run(t, "check", map[string]any{"store": "registry-us"})
	want := "this host keeps no settings for the store registry-us in " + filepath.Join(h.root, ".spotlight", "working-copy-stores", "registry-us.env")
	if err == nil || answered["error"] != want {
		t.Errorf("check answered %v, %v", answered, err)
	}

	if err := os.WriteFile(filepath.Join(h.root, ".spotlight", "working-copy-stores", "registry-us.env"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	answered, err = h.run(t, "check", map[string]any{"store": "registry-us"})
	if err == nil || !strings.HasSuffix(answered["error"].(string), "registry-us.env names no REGISTRY_HOOK_REPOSITORY") {
		t.Errorf("check answered %v, %v", answered, err)
	}
}

func TestRegistryRefusesAStoreNameOutsideItsSettings(t *testing.T) {
	h := setUpRegistry(t)

	for _, store := range []string{"../registry-eu", ".hidden"} {
		answered, err := h.run(t, "check", map[string]any{"store": store})

		if err == nil || answered["error"] != "the store "+store+" is not a name this hook takes: it may not hold / or start with ." {
			t.Errorf("check of %s answered %v, %v", store, answered, err)
		}
	}
}

func TestRegistryRemovesTheSnapshotOnce(t *testing.T) {
	h := setUpRegistry(t)
	h.touch(t, "tags", "spotlight-archive_1")

	answered, err := h.run(t, "remove", map[string]any{"store": "registry-eu", "snapshot": "spotlight-archive_1"})
	if err != nil || len(answered) != 0 {
		t.Fatalf("remove answered %v, %v", answered, err)
	}
	if h.holds("tags", "spotlight-archive_1") {
		t.Error("the tag is still there")
	}

	again, err := h.run(t, "remove", map[string]any{"store": "registry-eu", "snapshot": "spotlight-archive_1"})
	if err != nil || len(again) != 0 {
		t.Errorf("a second remove answered %v, %v", again, err)
	}
}

func TestRegistryClosesByRemovingTheVolume(t *testing.T) {
	h := setUpRegistry(t)
	h.touch(t, "volumes", "spotlight-runner_1")

	answered, err := h.run(t, "close", map[string]any{"store": "registry-eu", "name": "runner_1"})
	if err != nil || len(answered) != 0 || h.holds("volumes", "spotlight-runner_1") {
		t.Fatalf("close answered %v, %v", answered, err)
	}

	again, err := h.run(t, "close", map[string]any{"store": "registry-eu", "name": "runner_1"})
	if err != nil || len(again) != 0 {
		t.Errorf("a second close answered %v, %v", again, err)
	}
}
