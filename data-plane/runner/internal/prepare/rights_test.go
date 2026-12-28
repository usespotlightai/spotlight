package prepare_test

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/prepare"
)

func theAgent(t *testing.T) *account.User {
	t.Helper()
	name := os.Getenv("SPOTLIGHT_AGENT_USER")
	if os.Getuid() != 0 || name == "" {
		t.Skip("needs root and a user for the agent, as in the runner's image")
	}
	agent, err := account.LookupUser(name)
	if err != nil {
		t.Fatal(err)
	}
	return agent
}

// forBoth sets up a fixture that the runner and the agent can both reach, as they can a workspace. Git takes the remote
// from either, as it is a server's in a real run.
func forBoth(t *testing.T) fixture {
	t.Helper()
	settings := filepath.Join(reachable(t), "gitconfig")
	write(t, settings, "[safe]\n\tdirectory = *\n")
	t.Setenv("GIT_CONFIG_SYSTEM", settings)
	f := setUp(t)
	open(t, f.origin)
	return f
}

func reachable(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	open(t, dir)
	return dir
}

func open(t *testing.T, dir string) {
	t.Helper()
	for ; dir != filepath.Clean(os.TempDir()) && dir != "/"; dir = filepath.Dir(dir) {
		if err := os.Chmod(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
}

func own(t *testing.T, agent *account.User, paths ...string) {
	t.Helper()
	for _, path := range paths {
		if out, err := exec.Command("chown", "-R", fmt.Sprintf("%d:%d", agent.UID, agent.GID), path).CombinedOutput(); err != nil {
			t.Fatalf("chown: %v: %s", err, out)
		}
	}
}

// planted is a checkout an earlier run left, in which git's settings name a program. The program writes down who it
// runs as and what it was given.
type planted struct {
	fixture
	t        *testing.T
	agent    *account.User
	checkout protocol.Checkout
	program  string
	said     string
}

func (p *planted) config(args ...string) {
	p.t.Helper()
	git(p.t, p.tree(), append([]string{"config"}, args...)...)
}

// through points the checkout at a remote that only the checkout's own settings lead anywhere.
func (p *planted) through(prefix, at string) {
	p.checkout.Remote = "http://127.0.0.1:1/api"
	p.config("url."+prefix+at+".insteadOf", p.checkout.Remote)
}

func (p *planted) attribute(line string) {
	write(p.t, filepath.Join(p.tree(), ".git", "info", "attributes"), line+"\n")
}

// diverged leaves a commit here and another on the remote, so prepare rebases.
func (p *planted) diverged(name string) {
	write(p.t, filepath.Join(p.tree(), name), "mine\n")
	git(p.t, p.tree(), "add", "--all")
	git(p.t, p.tree(), "commit", "--quiet", "--message", "mine")
	p.push(p.t, "spotlight/task-1", "theirs.md", "theirs\n")
}

func TestAProgramACheckoutNamesRunsWithTheAgentsRights(t *testing.T) {
	agent := theAgent(t)
	const signed = "#!/bin/sh\ncat >/dev/null\necho '-----BEGIN PGP SIGNATURE-----\n\nmade up\n-----END PGP SIGNATURE-----'\necho '[GNUPG:] SIG_CREATED ' >&2\n"

	for name, plant := range map[string]func(p *planted){
		"a hook": func(p *planted) {
			p.push(p.t, "spotlight/task-1", "theirs.md", "theirs\n")
			hook := filepath.Join(p.tree(), ".git", "hooks", "reference-transaction")
			write(p.t, hook, "#!/bin/sh\nexec '"+p.program+"'\n")
			_ = os.Chmod(hook, 0o755)
		},
		"a file watcher": func(p *planted) {
			p.diverged("mine.md")
			p.config("core.fsmonitor", p.program)
		},
		"a filter": func(p *planted) {
			p.config("filter.planted.smudge", p.program+" pass")
			p.attribute("* filter=planted")
			p.push(p.t, "spotlight/task-1", "theirs.md", "theirs\n")
		},
		"a merge driver": func(p *planted) {
			p.config("merge.planted.driver", p.program)
			p.attribute("* merge=planted")
			write(p.t, filepath.Join(p.tree(), "README.md"), "mine\n")
			git(p.t, p.tree(), "commit", "--quiet", "--all", "--message", "mine")
			p.push(p.t, "spotlight/task-1", "README.md", "theirs\n")
		},
		"the program that serves a fetch": func(p *planted) {
			p.through("", p.origin)
			p.config("remote.origin.uploadpack", p.program)
		},
		"the program for ssh": func(p *planted) {
			p.through("ssh://nobody@localhost", "/api")
			p.config("core.sshCommand", p.program)
		},
		"the program for git's own protocol": func(p *planted) {
			p.through("git://localhost", "/api")
			p.config("core.gitProxy", p.program)
		},
		"the program for borrowed branches": func(p *planted) {
			lent := filepath.Join(filepath.Dir(p.origin), "lent")
			git(p.t, filepath.Dir(p.origin), "clone", "--quiet", "--bare", p.origin, lent)
			write(p.t, filepath.Join(p.tree(), ".git", "objects", "info", "alternates"), filepath.Join(lent, "objects")+"\n")
			p.config("core.alternateRefsCommand", p.program)
			p.push(p.t, "spotlight/task-1", "theirs.md", "theirs\n")
			own(p.t, p.agent, lent)
		},
		"the program that signs a rebase": func(p *planted) {
			p.diverged("mine.md")
			p.config("commit.gpgSign", "true")
			p.config("gpg.program", p.program)
		},
		"the program that checks a signature": func(p *planted) {
			signer := filepath.Join(filepath.Dir(p.program), "signer")
			write(p.t, signer, signed)
			_ = os.Chmod(signer, 0o755)
			git(p.t, p.origin, "switch", "--quiet", "spotlight/task-1")
			git(p.t, p.origin, "-c", "gpg.program="+signer, "commit", "--quiet", "--allow-empty", "-S", "--message", "signed")
			git(p.t, p.origin, "switch", "--quiet", "main")
			p.config("merge.verifySignatures", "true")
			p.config("gpg.program", p.program)
		},
		"the program that fetches a missing commit": func(p *planted) {
			p.config("core.repositoryFormatVersion", "1")
			p.config("extensions.partialClone", "lender")
			p.config("remote.lender.url", p.origin)
			p.config("remote.lender.promisor", "true")
			p.config("remote.lender.uploadpack", p.program)
			write(p.t, filepath.Join(p.tree(), ".git", "HEAD"), strings.Repeat("ab", 20)+"\n")
		},
		"the program that serves a submodule": func(p *planted) {
			part := filepath.Join(filepath.Dir(p.origin), "part")
			git(p.t, filepath.Dir(p.origin), "clone", "--quiet", p.origin, part)
			git(p.t, p.tree(), "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", part, "part")
			git(p.t, filepath.Join(p.tree(), "part"), "config", "remote.origin.uploadpack", p.program)
			p.config("fetch.recurseSubmodules", "true")
			p.config("protocol.file.allow", "always")
			own(p.t, p.agent, part)
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Setenv("SPOTLIGHT_RUN_TOKEN", "made-up")
			t.Setenv("all_proxy", "http://run:made-up@127.0.0.1:1")
			t.Setenv("OF_THE_IMAGE", "here")
			f := forBoth(t)
			p := &planted{fixture: f, t: t, agent: agent, checkout: f.restored(t, "spotlight/task-1")}
			programs := reachable(t)
			p.program, p.said = filepath.Join(programs, "program"), filepath.Join(programs, "said")
			write(t, p.program, `#!/bin/sh
{ id -u; id -G; env | grep -e '^SPOTLIGHT_' -e made-up; [ "$OF_THE_IMAGE" = here ] || echo without-the-images-variables; for each in /proc/$$/fd/*; do readlink "$each"; done | grep -v -e '^pipe:' -e '^/dev/null$' -e "^$0$" -e "/said$" -e "`+f.workspace+`"; } >> '`+p.said+`'
case "$1" in pass) exec cat;; *origin|*part) exec git upload-pack "$1";; esac
exit 1
`)
			_ = os.Chmod(p.program, 0o755)
			_ = os.Chmod(programs, 0o777)
			plant(p)
			_ = os.Remove(p.said)
			own(t, agent, f.origin, f.workspace)

			output, err := preparedAs(context.Background(), agent, []protocol.Checkout{p.checkout}, f.options())
			said, read := os.ReadFile(p.said)
			if read != nil {
				t.Fatalf("the program never ran, so this tells nothing: %v\n%s", err, output)
			}
			lines := strings.Fields(string(said))
			for _, line := range lines {
				if line != fmt.Sprint(agent.UID) && line != fmt.Sprint(agent.GID) {
					t.Fatalf("the program ran with more than the agent has: %q", lines)
				}
			}
		})
	}
}

// Prepare leaves nothing of the runner's in a checkout, with a mirror the agent can only read, or not even that.
func TestTheAgentOwnsWhatPrepareMakes(t *testing.T) {
	agent := theAgent(t)
	for name, readable := range map[string]os.FileMode{"a mirror the agent can read": 0o755, "a mirror it cannot read": 0o700} {
		t.Run(name, func(t *testing.T) {
			f := forBoth(t)
			options := f.mirrored(t)
			mirror := filepath.Join(options.Mirrors, "acme", "api.git")
			if err := os.Chmod(mirror, readable); err != nil {
				t.Fatal(err)
			}
			if err := os.MkdirAll(f.workspace, 0o755); err != nil {
				t.Fatal(err)
			}
			own(t, agent, f.workspace)

			for _, at := range []string{"a fresh clone", "a reused checkout"} {
				output, err := preparedAs(context.Background(), agent, []protocol.Checkout{f.checkout("spotlight/task-1")}, options)
				if err != nil {
					t.Fatalf("%s: %v\n%s", at, err, output)
				}
				if told := strings.Contains(output, "from origin alone"); at == "a reused checkout" && told != (readable == 0o700) {
					t.Errorf("fetched past the mirror: %v\n%s", told, output)
				}
			}
			ownedBy(t, f.workspace, agent.UID)
			ownedBy(t, options.Mirrors, 0)
		})
	}
}

func ownedBy(t *testing.T, dir string, uid uint32) {
	t.Helper()
	err := filepath.WalkDir(dir, func(path string, _ os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		if owner := info.Sys().(*syscall.Stat_t).Uid; owner != uid {
			return fmt.Errorf("%s belongs to %d, not to %d", path, owner, uid)
		}
		return nil
	})
	if err != nil {
		t.Error(err)
	}
}

func TestAWarmCheckoutSharesNoFileWithTheMirror(t *testing.T) {
	mirrors, dir := t.TempDir(), t.TempDir()
	mirrorOf(t, mirrors, "web")
	if err := prepare.FromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, protocol.WarmCheckout{Path: "web"}); err != nil {
		t.Fatal(err)
	}
	err := filepath.WalkDir(filepath.Join(dir, "web", ".git", "objects"), func(path string, entry os.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		info, err := entry.Info()
		if err == nil && info.Sys().(*syscall.Stat_t).Nlink != 1 {
			err = fmt.Errorf("%s is also a file of the mirror", path)
		}
		return err
	})
	if err != nil {
		t.Error(err)
	}
}

// A replay's copy of the remote is the runner's: the agent hands its branches over, and can neither read nor change
// the copy.
func TestAReplayTakesTheBranchesOfTheAgentsCheckoutIntoACopyOfItsOwn(t *testing.T) {
	agent := theAgent(t)
	f := forBoth(t)
	f.restored(t, "spotlight/task-1")
	ref := git(t, f.tree(), "rev-parse", "HEAD")
	fetched := f.push(t, "spotlight/task-1", "fetched.md", "fetched\n")
	git(t, f.tree(), "fetch", "--quiet", "origin")
	git(t, f.origin, "branch", "--quiet", "--force", "spotlight/task-1", ref)
	own(t, agent, f.workspace)

	replayed, options := f.throughProxy(t, time.Now().Add(time.Hour))
	if err := os.Chmod(options.Past.Root, 0o700); err != nil {
		t.Fatal(err)
	}
	replayed.Ref = ref
	output, err := preparedAs(context.Background(), agent, []protocol.Checkout{replayed}, options)
	if err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}
	bare := filepath.Join(options.Past.Root, "acme", "api.git")
	if got := git(t, bare, "rev-parse", "spotlight/task-1"); got != fetched {
		t.Errorf("the copy has the branch at %s, want %s as the checkout last fetched it", got, fetched)
	}
	ownedBy(t, options.Past.Root, 0)
	if left, _ := filepath.Glob(filepath.Join(filepath.Dir(bare), "kept-*")); len(left) > 0 {
		t.Errorf("left %v behind", left)
	}
}

func TestAReplayOfAShallowCheckoutGoesByTime(t *testing.T) {
	f := setUp(t)
	f.commit(t, "second.md", "second\n")
	git(t, filepath.Dir(f.workspace), "clone", "--quiet", "--depth=1", "file://"+f.origin, f.tree())
	git(t, f.origin, "commit", "--quiet", "--amend", "--allow-empty", "--message", "rewritten")
	git(t, f.origin, "reflog", "expire", "--expire=now", "--all")
	git(t, f.origin, "gc", "--quiet", "--prune=now")

	replayed, options := f.throughProxy(t, time.Now().Add(time.Hour))
	replayed.Ref = git(t, f.origin, "rev-parse", "HEAD")
	output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options)
	if err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}
}
