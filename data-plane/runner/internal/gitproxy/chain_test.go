package gitproxy

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
)

func TestAChainLeadsOnlyThroughTrueCommits(t *testing.T) {
	dir := aRepo(t)
	ids := inARow(t, dir, "0", "1", "2", "3")
	names := gitRun(t, dir, "commit-tree", ids[0]+"^{tree}", "-p", ids[1], "-m", "one\n\nparent "+ids[0])
	raw, err := exec.Command("git", "-C", dir, "cat-file", "commit", ids[1]).Output()
	if err != nil {
		t.Fatal(err)
	}
	stored := exec.Command("git", "-C", dir, "hash-object", "-w", "-t", "blob", "--stdin")
	stored.Stdin = bytes.NewReader(raw)
	blob, err := stored.Output()
	if err != nil {
		t.Fatal(err)
	}

	for name, c := range map[string]struct {
		chain   []string
		leads   bool
		damaged bool
	}{
		"every commit":                       {chain: []string{ids[3], ids[2], ids[1]}, leads: true},
		"a commit left out":                  {chain: []string{ids[3], ids[1]}},
		"a last commit that leads elsewhere": {chain: []string{ids[3], ids[2]}},
		"a parent named in the message":      {chain: []string{names}},
		"a commit that is missing":           {chain: []string{strings.Repeat("ab", 20)}},
		"a blob that reads like a commit":    {chain: []string{strings.TrimSpace(string(blob))}, damaged: true},
	} {
		t.Run(name, func(t *testing.T) {
			leads, err := pushLimits.leads(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, ids[0], c.chain)
			if wrong := (*falseObjectError)(nil); leads != c.leads || errors.As(err, &wrong) != c.damaged {
				t.Errorf("leads = %v, %v, want %v, damaged %v", leads, err, c.leads, c.damaged)
			}
		})
	}
}

// A chain this long fills both pipes, so git has to be asked while its answers are read.
func TestALongChainDoesNotHoldThePush(t *testing.T) {
	const commits = 8000
	dir := aRepo(t)
	var stream strings.Builder
	for at := range commits {
		fmt.Fprintf(&stream, "commit refs/heads/main\ncommitter A <a@b.c> %d +0000\ndata 0\n\n", 1_700_000_000+at)
	}
	load := exec.Command("git", "-C", dir, "fast-import", "--quiet")
	load.Stdin = strings.NewReader(stream.String())
	if output, err := load.CombinedOutput(); err != nil {
		t.Fatalf("git fast-import: %v: %s", err, output)
	}
	first := gitRun(t, dir, "rev-list", "--max-parents=0", "refs/heads/main")
	last := gitRun(t, dir, "rev-parse", "refs/heads/main")

	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	if yes, err := pushLimits.contains(ctx, checkout{dir: dir, as: account.OwnerOf(nil)}, first, last); !yes || err != nil {
		t.Errorf("contains = %v, %v, want yes", yes, err)
	}
}

// A replaced commit neither adds a parent nor makes its checkout look damaged.
func TestReplacedCommitsDoNotCount(t *testing.T) {
	dir := aRepo(t)
	ids := inARow(t, dir, "0", "1", "2")
	alone := gitRun(t, dir, "commit-tree", ids[0]+"^{tree}", "-m", "alone")
	gitRun(t, dir, "replace", "--graft", alone, ids[0])
	gitRun(t, dir, "replace", ids[1], alone)

	if yes, err := pushLimits.contains(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, ids[0], alone); yes || err != nil {
		t.Errorf("a parent that only a replacement has: %v, %v, want no", yes, err)
	}
	if yes, err := pushLimits.contains(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, ids[0], ids[2]); !yes || err != nil {
		t.Errorf("a history with a replaced commit: %v, %v, want yes", yes, err)
	}
}

// A checkout can name a program for git to fetch missing objects with. Checking a push starts none.
func TestAMissingCommitStartsNoProgramOfTheCheckout(t *testing.T) {
	dir := aRepo(t)
	head := inARow(t, dir, "0")[0]
	started := filepath.Join(t.TempDir(), "started")
	program := filepath.Join(t.TempDir(), "program")
	if err := os.WriteFile(program, []byte("#!/bin/sh\n: > '"+started+"'\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	gitRun(t, dir, "config", "core.repositoryFormatVersion", "1")
	gitRun(t, dir, "config", "extensions.partialClone", "origin")
	gitRun(t, dir, "config", "remote.origin.url", t.TempDir())
	gitRun(t, dir, "config", "remote.origin.promisor", "true")
	gitRun(t, dir, "config", "remote.origin.uploadpack", program)
	gitRun(t, dir, "config", "protocol.file.allow", "always")
	missing := strings.Repeat("ab", 20)

	if yes, err := pushLimits.contains(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, missing, head); yes || err != nil {
		t.Errorf("contains = %v, %v, want no", yes, err)
	}
	if yes, err := pushLimits.leads(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, head, []string{missing}); yes || err != nil {
		t.Errorf("leads = %v, %v, want no", yes, err)
	}
	if _, err := os.Stat(started); err == nil {
		t.Fatal("a program of the checkout ran")
	}

	_ = exec.Command("git", "-C", dir, "cat-file", "-e", missing).Run()
	if _, err := os.Stat(started); err != nil {
		t.Fatal("plain git does not run the program either, so this test tells nothing")
	}
}

func TestARefusedPushIsAnsweredHereForEachBranch(t *testing.T) {
	workspace := t.TempDir()
	dir := filepath.Join(workspace, "api")
	if err := os.Rename(aRepo(t), dir); err != nil {
		t.Fatal(err)
	}
	ids := inARow(t, dir, "0", "1", "2")
	forged := gitRun(t, dir, "commit-tree", ids[2]+"^{tree}", "-p", ids[0], "-m", "forged")
	file := func(id string) string { return filepath.Join(dir, ".git", "objects", id[:2], id[2:]) }
	if err := os.Rename(file(forged), file(ids[1])); err != nil {
		t.Fatal(err)
	}

	control := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("a refused push reached the control plane")
	}))
	defer control.Close()
	served, err := Serve(control.URL, "runner-token", "run_1", workspace, []string{"api"}, account.OwnerOf(nil), false, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = served.Close() }()

	pushed := func(capabilities string) (int, string) {
		body := packet(ids[0]+" "+ids[2]+" refs/heads/one\x00"+capabilities+"\n") +
			packet(ids[0]+" "+ids[2]+" refs/heads/two\n") + "0000PACK"
		answer, err := http.Post(served.Remote+"/api/git-receive-pack", "application/x-git-receive-pack-request", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		defer answer.Body.Close()
		text, _ := io.ReadAll(answer.Body)
		return answer.StatusCode, string(text)
	}

	status, report := pushed("report-status")
	for _, ref := range []string{"one", "two"} {
		if status != http.StatusOK || !strings.Contains(report, "ng refs/heads/"+ref+" Nothing was pushed.") {
			t.Errorf("no reason for %s: %d %q", ref, status, report)
		}
	}
	if status, text := pushed("delete-refs"); status != http.StatusForbidden || !strings.HasPrefix(text, "Nothing was pushed.") {
		t.Errorf("a push that asks for no report got %d %q", status, text)
	}
}

type answerAfter struct {
	*httptest.ResponseRecorder
	t    *testing.T
	pack *strings.Reader
}

func (a answerAfter) Write(part []byte) (int, error) {
	if a.pack.Len() > 0 {
		a.t.Error("answered before the whole pack was read")
	}
	return a.ResponseRecorder.Write(part)
}

func TestARefusedPushIsReadToItsEndFirst(t *testing.T) {
	for _, capabilities := range [][]string{nil, {"report-status"}, {"report-status", "side-band-64k"}} {
		pack := strings.NewReader(strings.Repeat("x", 1<<20))
		answer := answerAfter{httptest.NewRecorder(), t, pack}
		refusePush(answer, pack, commands{updates: []update{{ref: "refs/heads/main"}}, capabilities: capabilities}, "no")
		if answer.Body.Len() == 0 {
			t.Errorf("no answer with %v", capabilities)
		}
	}
}
