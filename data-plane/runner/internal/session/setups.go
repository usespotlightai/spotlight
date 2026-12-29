package session

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/prepare"
	"usespotlight.ai/data-plane/runner/internal/workspace"
)

// setupRecordPath is where the working copy keeps the record of its setups. The record must never outlive what
// the setups built, so it goes wherever that goes: see setupOutputs.
const setupRecordPath = ".spotlight/setups.json"

// setupRecordVersion is the version of the record's file this runner reads and writes. A file of another version
// is not readable, and its setups run again.
const setupRecordVersion = 1

// setup is one setup a run gives a checkout: the command the line names for it, or one Spotlight detected from a
// lockfile.
type setup struct {
	// path is where the setup runs, relative to the workspace: the checkout, or a directory of it for a detected one.
	path    string
	command string
	// staysInTree says whether what the setup builds is known to stay in the working copy, so a record of it
	// can hold in another sandbox: see prepare.InstallsInTree.
	staysInTree bool
}

// key names the setup in the record.
func (s setup) key() setupKey {
	return setupKey{path: s.path, command: s.command}
}

// setupKey names a setup in the record. One directory can have two, as for a package-lock.json and a uv.lock.
type setupKey struct {
	path    string
	command string
}

// setupDigest stands for what a setup depends on: its command, its dependency files and the fingerprint of the
// secrets in its environment. It is an unsalted hash, so it can be checked against the inputs of an archived
// working copy; the agent's own environment holds the same secrets, so it discloses nothing the agent lacks.
type setupDigest string

// toolchainID stands for what the installs of a setup were built for: the Node.js and Python it found, the CPU
// architecture and the C library. An empty one is a toolchain that could not be told, and matches none.
type toolchainID string

// sandboxID names a sandbox for as long as its runner lives, so the record tells the setups it ran from those
// that a restored working copy brought from another.
type sandboxID string

func newSandboxID() sandboxID {
	return sandboxID(rand.Text())
}

// recordedSetup is what the record keeps of a setup that succeeded.
type recordedSetup struct {
	digest  setupDigest
	sandbox sandboxID
	// toolchain is taken only for a setup whose output stays in the tree, the one record that can hold elsewhere.
	toolchain toolchainID
	// staysInTree says whether what the setup built was found to stay in the working copy, as its virtual
	// environment's Python did too.
	staysInTree bool
}

// setupRecord holds the setups that are done in the working copy, each as its last run left it.
type setupRecord map[setupKey]recordedSetup

// setupRecordFile is the record as the working copy keeps it.
type setupRecordFile struct {
	Version int                 `json:"version"`
	Setups  []recordedSetupFile `json:"setups"`
}

type recordedSetupFile struct {
	Path        string `json:"path"`
	Command     string `json:"command"`
	Digest      string `json:"digest"`
	Sandbox     string `json:"sandbox"`
	Toolchain   string `json:"toolchain"`
	StaysInTree bool   `json:"staysInTree"`
}

// sandboxNow is what a record from another sandbox must match in this one.
type sandboxNow struct {
	sandbox sandboxID
	// toolchain gives this sandbox's toolchain, which is probed only when asked for.
	toolchain func() toolchainID
	// pythonTravels says whether the virtual environment of a setup, if it has one, runs a Python that moves with
	// the working copy.
	pythonTravels func(s setup) bool
}

// holds tells whether the record spares the setup from running: it last succeeded on the inputs and secrets it
// has now, in this sandbox, or in another with the same toolchain where what it built stays in the working copy.
func (r setupRecord) holds(s setup, digest setupDigest, now sandboxNow) bool {
	recorded, ok := r[s.key()]
	if !ok || recorded.digest != digest {
		return false
	}
	if now.sandbox != "" && recorded.sandbox == now.sandbox {
		return true
	}
	return s.staysInTree && recorded.staysInTree && recorded.toolchain != "" && recorded.toolchain == now.toolchain() &&
		now.pythonTravels(s)
}

// without gives the record less the setups of the checkouts, which a run is about to record again.
func (r setupRecord) without(checkouts []string) setupRecord {
	kept := setupRecord{}
	for key, recorded := range r {
		if !slices.ContainsFunc(checkouts, func(checkout string) bool { return within(key.path, checkout) }) {
			kept[key] = recorded
		}
	}
	return kept
}

// setUpCheckouts names the checkouts that the setups run in.
func setUpCheckouts(checkouts []protocol.Checkout, setups []setup) []string {
	var setUp []string
	for _, checkout := range checkouts {
		if slices.ContainsFunc(setups, func(s setup) bool { return within(s.path, checkout.Path) }) {
			setUp = append(setUp, checkout.Path)
		}
	}
	return setUp
}

func within(name, checkout string) bool {
	name, checkout = path.Clean(name), path.Clean(checkout)
	return checkout == "." || name == checkout || strings.HasPrefix(name, checkout+"/")
}

// readSetupRecord reads the working copy's record. A working copy without one, or with one that cannot be read,
// has no setup to skip.
func readSetupRecord(space *workspace.Workspace, log *slog.Logger) setupRecord {
	root, err := os.OpenRoot(space.Dir)
	if err != nil {
		log.Warn("could not open the workspace to read the setup record; setting up again", "error", err)
		return setupRecord{}
	}
	defer root.Close()

	raw, err := root.ReadFile(setupRecordPath)
	if errors.Is(err, fs.ErrNotExist) {
		return setupRecord{}
	}
	if err != nil {
		log.Warn("could not read the setup record; setting up again", "error", err)
		return setupRecord{}
	}

	var kept setupRecordFile
	if err := json.Unmarshal(raw, &kept); err != nil {
		log.Warn("the setup record is not readable; setting up again", "error", err)
		return setupRecord{}
	}
	if kept.Version != setupRecordVersion {
		log.Warn("the setup record is of another version; setting up again", "version", kept.Version)
		return setupRecord{}
	}
	record := setupRecord{}
	for _, each := range kept.Setups {
		record[setupKey{path: each.Path, command: each.Command}] = recordedSetup{
			digest:      setupDigest(each.Digest),
			sandbox:     sandboxID(each.Sandbox),
			toolchain:   toolchainID(each.Toolchain),
			staysInTree: each.StaysInTree,
		}
	}
	return record
}

// keep makes r the working copy's record. Should that fail it removes the record, so that no setup counts as done
// that might not be.
func (r setupRecord) keep(space *workspace.Workspace, owner *account.User, log *slog.Logger) {
	if len(r) == 0 {
		forgetSetups(space, log)
		return
	}

	kept := setupRecordFile{Version: setupRecordVersion, Setups: make([]recordedSetupFile, 0, len(r))}
	for key, recorded := range r {
		kept.Setups = append(kept.Setups, recordedSetupFile{
			Path: key.path, Command: key.command, Digest: string(recorded.digest), Sandbox: string(recorded.sandbox),
			Toolchain: string(recorded.toolchain), StaysInTree: recorded.staysInTree,
		})
	}
	slices.SortFunc(kept.Setups, func(a, b recordedSetupFile) int {
		return cmp.Or(cmp.Compare(a.Path, b.Path), cmp.Compare(a.Command, b.Command))
	})

	raw, err := json.Marshal(kept)
	if err == nil {
		err = space.Replace(setupRecordPath, owner, func(file io.Writer) error {
			_, err := file.Write(raw)
			return err
		})
	}
	if err != nil {
		log.Warn("could not keep the setup record; removing it", "error", err)
		forgetSetups(space, log)
	}
}

// forgetSetups removes the working copy's record, so every setup runs again.
func forgetSetups(space *workspace.Workspace, log *slog.Logger) {
	if err := space.Remove(setupRecordPath); err != nil {
		log.Warn("could not remove the setup record; a setup may be skipped that did not finish", "error", err)
	}
}

// digestOf takes the digest of what the setup depends on now.
func digestOf(ctx context.Context, as account.Owner, tree string, s setup, secrets string) (setupDigest, error) {
	inputs, err := prepare.SetupInputs(ctx, as, tree, s.command)
	if err != nil {
		return "", err
	}
	digest := sha256.Sum256(fmt.Appendf(nil, "inputs %s\nsecrets %s\n", inputs, secrets))
	return setupDigest(hex.EncodeToString(digest[:])), nil
}

// toolchainOf takes the identity of the toolchain that setups in dir find, or an empty one where it cannot be told.
func toolchainOf(ctx context.Context, dir string, as *account.User, env map[string]string, log *slog.Logger) toolchainID {
	toolchain, err := prepare.Toolchain(ctx, dir, account.OwnerOf(as), env)
	if err != nil {
		log.Warn("could not tell the setups' toolchain; their records hold in this sandbox only", "error", err)
		return ""
	}
	digest := sha256.Sum256([]byte(toolchain))
	return toolchainID(hex.EncodeToString(digest[:]))
}

// pythonTravels says whether the virtual environment that a setup left in the workspace dir, if any, runs a Python
// that moves with the working copy. Where the agent's home is not known, it is not known to.
func (o Options) pythonTravels(dir string, s setup, log *slog.Logger) bool {
	home, err := os.UserHomeDir()
	if o.AgentUser != nil {
		home, err = o.AgentUser.Home, nil
	}
	if err == nil && home == "" {
		err = errors.New("the agent has no home directory")
	}
	if err != nil {
		log.Warn("could not tell where the agent's home is; the setup's record holds in this sandbox only", "error", err)
		return false
	}
	return prepare.PythonTravels(dir, filepath.Join(dir, s.path), home)
}

// setupOutputs names what an archive leaves out for the line's named setups to build again: the git-ignored files
// of each checkout the line names a setup for, and with them the record of the setups. Setups that Spotlight
// detected do not count, so what they build is archived; their record leaves with the named setups' all the same,
// and in a fresh sandbox they set up again.
//
// leaveOut is what the archive leaves out. keep is what a restore in the same sandbox keeps of its own: the same,
// less the record when some checkout's ignored files could not be listed, as part of what its setup built is then
// lost.
func setupOutputs(ctx context.Context, as account.Owner, space *workspace.Workspace, checkouts []protocol.Checkout) (leaveOut, keep []string, err error) {
	var named []string
	for _, checkout := range checkouts {
		if checkout.Setup != "" {
			named = append(named, checkout.Path)
		}
	}
	if len(named) == 0 {
		return nil, nil, nil
	}

	ignored, err := space.Ignored(ctx, as, named)
	leaveOut = append(slices.Clone(ignored), setupRecordPath)
	if err != nil {
		return leaveOut, ignored, err
	}
	return leaveOut, leaveOut, nil
}

// withoutSetupRecord gives what a restore keeps less the record of the setups, for a run that must not trust the
// setups this sandbox ran.
func withoutSetupRecord(keep []string) []string {
	return slices.DeleteFunc(slices.Clone(keep), func(path string) bool { return path == setupRecordPath })
}
