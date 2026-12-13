// Package workingcopyhook keeps the workspaces of sandboxes in a store that an operator's program, the working copy
// hook, reaches. Spotlight knows nothing of the store: a hook can keep working copies as branches of a block store,
// as file system snapshots, or as anything that opens a directory or a Docker volume and freezes it under a name.
//
// The host runs the hook once for each event, as `<hook> <event>`, with one JSON object on standard input. The hook
// answers with one JSON object on standard output and exits 0, or exits with another status and may print
// {"error": "..."} to say why. Every request carries "version": 1 and the event's fields:
//
//	check    {store}                       can this host serve the store? Answers {}.
//	open     {store, base, name, from}     open the working copy of sandbox name from snapshot from, else from the
//	                                       snapshot base, else as the hook sees fit. Answers {"dir": "<absolute
//	                                       directory>"} or {"volume": "<Docker volume>"}, never both, and
//	                                       "restored": true when it opened from from.
//	snapshot {store, name, snapshot}       freeze everything written to the working copy as snapshot. A snapshot
//	                                       never changes: refuse a name the store already holds. Answers {}.
//	close    {store, name}                 release the working copy, and remove the volume it opened, if any;
//	                                       its snapshots stay. Also comes after an open that failed: a name
//	                                       that is not open is closed already. Answers {}.
//	remove   {store, snapshot}             delete a snapshot of a removed archive. Answers {}.
//
// base and from are null or absent when there is none. The hook runs with only PATH, HOME and LANG of the host's
// environment, so no credential of Spotlight reaches it; it reads its own settings and the store's credentials.
package workingcopyhook

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"usespotlight.ai/data-plane/protocol"
)

const (
	Version = 1

	quickWait = 2 * time.Minute
	longWait  = 15 * time.Minute
	// A base snapshot uploads the whole set-up workspace, which can take longer than any archive.
	baseWait = protocol.BaseBuildWindow

	stateFile = "state.json"
	socketDir = "socket"
)

// volumeName is a name Docker takes for a volume.
var volumeName = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$`)

// Hook runs the working copy hook at path, and keeps what the host needs of each working copy under root.
type Hook struct {
	path string
	root string
}

func New(path, root string) *Hook {
	return &Hook{path: path, root: root}
}

// WorkingCopy is the workspace the hook opened for one sandbox: a directory of the host, or a Docker volume.
type WorkingCopy struct {
	hook  *Hook
	state state
}

type state struct {
	Name   string `json:"name"`
	Store  string `json:"store"`
	Dir    string `json:"dir,omitempty"`
	Volume string `json:"volume,omitempty"`
}

type request struct {
	Version  int     `json:"version"`
	Store    string  `json:"store"`
	Base     *string `json:"base,omitempty"`
	Name     string  `json:"name,omitempty"`
	From     *string `json:"from,omitempty"`
	Snapshot string  `json:"snapshot,omitempty"`
}

type answer struct {
	Dir      string `json:"dir"`
	Volume   string `json:"volume"`
	Restored bool   `json:"restored"`
	Error    string `json:"error"`
}

// Check says why this host cannot serve the store, or nil when it can.
func (h *Hook) Check(ctx context.Context, store protocol.WorkingCopyStore) error {
	if _, err := h.call(ctx, quickWait, "check", request{Store: store.Store}); err != nil {
		return fmt.Errorf("the working copy hook cannot serve %s: %w", store.Store, err)
	}
	return nil
}

// Open has the hook open the working copy of sandbox name from snapshot from, or from the store's base when from is
// empty or the hook cannot open it. It says whether the hook opened it from from.
func (h *Hook) Open(ctx context.Context, store protocol.WorkingCopyStore, name, from string) (*WorkingCopy, bool, error) {
	if !isEntry(name) {
		return nil, false, fmt.Errorf("the working copy name %q is not one path element", name)
	}
	if from != "" && !protocol.IsSnapshotName(from) {
		return nil, false, fmt.Errorf("the snapshot %q is not a snapshot name", from)
	}

	if err := os.MkdirAll(filepath.Join(h.root, name, socketDir), 0o755); err != nil {
		return nil, false, err
	}

	asked := request{Store: store.Store, Base: store.Base, Name: name}
	if from != "" {
		asked.From = &from
	}

	answered, err := h.call(ctx, longWait, "open", asked)
	if err != nil {
		_, _ = h.call(context.WithoutCancel(ctx), quickWait, "close", request{Store: store.Store, Name: name})
		_ = os.RemoveAll(filepath.Join(h.root, name))
		return nil, false, fmt.Errorf("open the working copy: %w", err)
	}

	opened := &WorkingCopy{hook: h, state: state{Name: name, Store: store.Store, Dir: answered.Dir, Volume: answered.Volume}}
	if err := answered.workspace(); err != nil {
		_ = opened.Close(context.WithoutCancel(ctx))
		return nil, false, err
	}

	if err := opened.save(); err != nil {
		_ = opened.Close(context.WithoutCancel(ctx))
		return nil, false, err
	}

	return opened, answered.Restored && from != "", nil
}

// Adopt takes over the working copy of sandbox name that an earlier host process left open.
func (h *Hook) Adopt(name string) (*WorkingCopy, bool) {
	if !isEntry(name) {
		return nil, false
	}

	body, err := os.ReadFile(filepath.Join(h.root, name, stateFile))
	if err != nil {
		return nil, false
	}

	var kept state
	if err := json.Unmarshal(body, &kept); err != nil || (kept.Dir == "") == (kept.Volume == "") || kept.Store == "" || kept.Name != name {
		return nil, false
	}
	return &WorkingCopy{hook: h, state: kept}, true
}

// Left names the working copies an earlier host process left open on this host.
func (h *Hook) Left() []string {
	entries, err := os.ReadDir(h.root)
	if err != nil {
		return nil
	}

	var names []string
	for _, entry := range entries {
		if _, err := os.Stat(filepath.Join(h.root, entry.Name(), stateFile)); err == nil {
			names = append(names, entry.Name())
		}
	}
	return names
}

// RemoveSnapshot has the hook delete a snapshot of a removed archive.
func (h *Hook) RemoveSnapshot(ctx context.Context, store protocol.WorkingCopyStore, snapshot string) error {
	if !protocol.IsSpotlightSnapshot(snapshot) {
		return fmt.Errorf("the snapshot %q is not one Spotlight grants", snapshot)
	}
	if _, err := h.call(ctx, quickWait, "remove", request{Store: store.Store, Snapshot: snapshot}); err != nil {
		return fmt.Errorf("remove snapshot %s: %w", snapshot, err)
	}
	return nil
}

// Dir is the directory the hook opened for the sandbox's workspace, empty when it opened a volume.
func (w *WorkingCopy) Dir() string { return w.state.Dir }

// Volume is the Docker volume the hook opened for the sandbox's workspace, empty when it opened a directory.
func (w *WorkingCopy) Volume() string { return w.state.Volume }

// Sockets is the directory of the sandbox's host socket.
func (w *WorkingCopy) Sockets() string { return filepath.Join(w.hook.root, w.state.Name, socketDir) }

// Snapshot has the hook freeze everything the sandbox wrote so far as snapshot name.
func (w *WorkingCopy) Snapshot(ctx context.Context, name string) error {
	if !protocol.IsSpotlightSnapshot(name) {
		return fmt.Errorf("the snapshot %q is not one Spotlight grants", name)
	}
	if _, err := w.hook.call(ctx, longWait, "snapshot", request{Store: w.state.Store, Name: w.state.Name, Snapshot: name}); err != nil {
		return fmt.Errorf("make snapshot %s: %w", name, err)
	}
	return nil
}

func (w *WorkingCopy) SnapshotBase(ctx context.Context, name string) error {
	if !protocol.IsBaseName(name) {
		return fmt.Errorf("%q cannot name a base", name)
	}
	if _, err := w.hook.call(ctx, baseWait, "snapshot", request{Store: w.state.Store, Name: w.state.Name, Snapshot: name}); err != nil {
		return fmt.Errorf("make base %s: %w", name, err)
	}
	return nil
}

// Close has the hook release the working copy once the sandbox is gone.
func (w *WorkingCopy) Close(ctx context.Context) error {
	if _, err := w.hook.call(ctx, longWait, "close", request{Store: w.state.Store, Name: w.state.Name}); err != nil {
		return fmt.Errorf("close the working copy: %w", err)
	}
	return os.RemoveAll(filepath.Join(w.hook.root, w.state.Name))
}

func (w *WorkingCopy) save() error {
	body, err := json.Marshal(w.state)
	if err != nil {
		return err
	}
	path := filepath.Join(w.hook.root, w.state.Name, stateFile)
	if err := os.WriteFile(path+".new", body, 0o600); err != nil {
		return err
	}
	return os.Rename(path+".new", path)
}

// workspace says why the hook's answer to open names no workspace the host can mount.
func (a answer) workspace() error {
	switch {
	case a.Dir != "" && a.Volume != "":
		return fmt.Errorf("the working copy hook opened both the directory %s and the volume %s", a.Dir, a.Volume)
	case a.Volume != "":
		if !volumeName.MatchString(a.Volume) {
			return fmt.Errorf("the working copy hook opened the volume %q, which is not a name Docker takes", a.Volume)
		}
		return nil
	case !filepath.IsAbs(a.Dir):
		return fmt.Errorf("the working copy hook opened %q, which is not an absolute directory", a.Dir)
	}
	if info, err := os.Stat(a.Dir); err != nil || !info.IsDir() {
		return fmt.Errorf("the working copy hook opened %s, which is not a directory", a.Dir)
	}
	return nil
}

// call runs the hook for one event. It passes on only PATH, HOME and LANG, so the hook sees no credential of the host.
func (h *Hook) call(caller context.Context, wait time.Duration, event string, asked request) (answer, error) {
	ctx, cancel := context.WithTimeout(caller, wait)
	defer cancel()

	asked.Version = Version
	body, err := json.Marshal(asked)
	if err != nil {
		return answer{}, err
	}

	command := exec.CommandContext(ctx, h.path, event)
	command.Cancel = func() error { return command.Process.Signal(syscall.SIGTERM) }
	command.WaitDelay = 10 * time.Second
	command.Env = environment()
	command.Stdin = bytes.NewReader(body)
	var stdout, stderr bytes.Buffer
	command.Stdout, command.Stderr = &stdout, &stderr

	ran := command.Run()

	var answered answer
	if stdout.Len() > 0 {
		if err := json.Unmarshal(bytes.TrimSpace(stdout.Bytes()), &answered); err != nil && ran == nil {
			return answer{}, fmt.Errorf("the hook answered %s with what is not one JSON object: %s", event, tail(stdout.String()))
		}
	}

	switch {
	case caller.Err() != nil:
		return answer{}, fmt.Errorf("the caller stopped waiting before the hook answered %s: %w", event, context.Cause(caller))
	case ctx.Err() != nil:
		return answer{}, fmt.Errorf("the hook did not answer %s within %s", event, wait)
	case ran != nil && answered.Error != "":
		return answer{}, errors.New(answered.Error)
	case ran != nil:
		return answer{}, fmt.Errorf("%s %s: %w: %s", h.path, event, ran, tail(stderr.String()))
	}
	return answered, nil
}

// isEntry says whether name is one entry of the root directory, so it can never reach outside the root.
func isEntry(name string) bool {
	return name != "" && name != "." && name != ".." && name == filepath.Base(name) && !strings.ContainsRune(name, filepath.Separator)
}

func environment() []string {
	var env []string
	for _, name := range []string{"PATH", "HOME", "LANG"} {
		if value, ok := os.LookupEnv(name); ok {
			env = append(env, name+"="+value)
		}
	}
	return env
}

func tail(text string) string {
	text = strings.TrimSpace(text)
	if len(text) > 400 {
		text = text[len(text)-400:]
	}
	return text
}
