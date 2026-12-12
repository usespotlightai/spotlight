package session

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

type deliveredCall struct {
	keys  []string
	paths []string
}

func indexed(t *testing.T, files ...protocol.MemoryFile) (*pathMemories, string, *[]deliveredCall) {
	t.Helper()
	return indexedFailing(t, 0, files...)
}

func indexedFailing(t *testing.T, failures int, files ...protocol.MemoryFile) (*pathMemories, string, *[]deliveredCall) {
	t.Helper()
	dir := t.TempDir()
	calls := []deliveredCall{}
	failing := failures
	index := newPathMemories(
		dir,
		[]protocol.Checkout{{Remote: "https://github.com/acme/api.git", Path: "api"}},
		files,
		func(_ context.Context, keys, paths []string) error {
			calls = append(calls, deliveredCall{keys: keys, paths: paths})
			if failing > 0 {
				failing--
				return errors.New("the control plane is down")
			}
			return nil
		},
	)

	return index, dir, &calls
}

func aboutUploads(key string, briefed bool) protocol.MemoryFile {
	return protocol.MemoryFile{
		Path:       ".spotlight/memory/" + key + ".md",
		Body:       "---\nrepository: acme/api\npaths:\n  - src/uploads\n---\nUploads retry in the request,\nnot from a queue.\n",
		Key:        key,
		Repository: &protocol.MemoryFileRepository{Owner: "acme", Name: "api"},
		Paths:      []string{"src/uploads"},
		Briefed:    briefed,
	}
}

func TestAPathTheAgentUsesShowsWhatTheTeamRemembersAboutIt(t *testing.T) {
	index, dir, calls := indexed(t, aboutUploads("delivery/upload-retries", false))

	note := index.touched(context.Background(), []string{filepath.Join(dir, "api/src/uploads/retry.ts")})

	want := "The team remembers this about `api/src/uploads/retry.ts`, which you just used:\n" +
		"- **delivery/upload-retries**: Uploads retry in the request, not from a queue."
	if note != want {
		t.Errorf("the note said %q", note)
	}
	if len(*calls) != 1 || !slices.Equal((*calls)[0].keys, []string{"delivery/upload-retries"}) {
		t.Errorf("recorded %v", *calls)
	}
}

func TestAMemoryIsShownOnlyOnce(t *testing.T) {
	index, dir, calls := indexed(t, aboutUploads("delivery/upload-retries", false))

	index.touched(context.Background(), []string{filepath.Join(dir, "api/src/uploads/retry.ts")})
	again := index.touched(context.Background(), []string{"api/src/uploads/queue.ts"})

	if again != "" || len(*calls) != 1 {
		t.Errorf("shown again: %q, recorded %v", again, *calls)
	}
}

func TestNothingIsShownForABriefedMemoryOrAnotherPath(t *testing.T) {
	index, dir, calls := indexed(t, aboutUploads("delivery/upload-retries", true), aboutUploads("delivery/billing-retries", false))

	if note := index.touched(context.Background(), []string{filepath.Join(dir, "api/src/billing.ts"), "/elsewhere/api/src/uploads/a.ts"}); note != "" {
		t.Errorf("the note said %q", note)
	}
	note := index.touched(context.Background(), []string{filepath.Join(dir, "api/src/uploads")})
	if strings.Contains(note, "delivery/upload-retries") || !strings.Contains(note, "delivery/billing-retries") {
		t.Errorf("the note said %q", note)
	}
	if len(*calls) != 1 {
		t.Errorf("recorded %v", *calls)
	}
}

func TestAToolThatUsedAPathShowsTheMemoryAtTheNextPrompt(t *testing.T) {
	index, dir, _ := indexed(t, aboutUploads("delivery/upload-retries", false))
	input, _ := json.Marshal(map[string]string{"file_path": filepath.Join(dir, "api/src/uploads/retry.ts")})
	data, _ := json.Marshal(protocol.ToolChanged{ID: "tool_1", Title: "Read", Input: input})

	index.saw(protocol.Event{Type: protocol.EventToolChanged, Data: data})

	if note := index.pending(context.Background()); !strings.Contains(note, "**delivery/upload-retries**") {
		t.Errorf("the note said %q", note)
	}
	if note := index.pending(context.Background()); note != "" {
		t.Errorf("shown again: %q", note)
	}
}

func TestAMemoryLearnedAtAnotherStationIsNeverShown(t *testing.T) {
	learned := aboutUploads("review/upload-retries", false)
	learned.Elsewhere = true
	index, dir, _ := indexed(t, learned)

	if note := index.touched(context.Background(), []string{filepath.Join(dir, "api/src/uploads/retry.ts")}); note != "" {
		t.Errorf("the note said %q", note)
	}
}

func TestAMemoryAboutAnotherRepositoryIsNeverShown(t *testing.T) {
	other := aboutUploads("delivery/upload-retries", false)
	other.Repository = &protocol.MemoryFileRepository{Owner: "elsewhere", Name: "api"}
	index, dir, _ := indexed(t, other)

	if note := index.touched(context.Background(), []string{filepath.Join(dir, "api/src/uploads/retry.ts")}); note != "" {
		t.Errorf("the note said %q", note)
	}
}

func TestMemoriesPastTheLimitAreShownAtTheNextPrompt(t *testing.T) {
	files := []protocol.MemoryFile{}
	used := []string{}
	for _, name := range []string{"a", "b", "c", "d", "e", "f", "g"} {
		file := aboutUploads("delivery/"+name, false)
		file.Paths = []string{"src/" + name}
		files = append(files, file)
		used = append(used, "api/src/"+name+"/index.ts")
	}
	index, _, calls := indexed(t, files...)

	first := index.touched(context.Background(), used)
	later := index.pending(context.Background())

	if strings.Count(first, "**delivery/") != maxDeliveredAtOnce {
		t.Errorf("the first note said %q", first)
	}
	if !strings.Contains(later, "**delivery/f**") || !strings.Contains(later, "**delivery/g**") {
		t.Errorf("the next note said %q", later)
	}
	if len(*calls) != 2 {
		t.Errorf("recorded %v", *calls)
	}
}

func TestAMemoryWhoseRecordFailedIsRecordedWithTheNextDelivery(t *testing.T) {
	second := aboutUploads("delivery/billing-retries", false)
	second.Paths = []string{"src/billing"}
	index, dir, calls := indexedFailing(t, 1, aboutUploads("delivery/upload-retries", false), second)

	index.touched(context.Background(), []string{filepath.Join(dir, "api/src/uploads/retry.ts")})
	index.touched(context.Background(), []string{filepath.Join(dir, "api/src/billing/charge.ts")})

	if len(*calls) != 2 || !slices.Equal((*calls)[1].keys, []string{"delivery/upload-retries", "delivery/billing-retries"}) {
		t.Errorf("recorded %v", *calls)
	}
}

func TestAToolPathNoMemoryIsAboutIsNotQueued(t *testing.T) {
	index, dir, _ := indexed(t, aboutUploads("delivery/upload-retries", false))
	input, _ := json.Marshal(map[string]string{"path": filepath.Join(dir, "api/src/billing.ts")})
	data, _ := json.Marshal(protocol.ToolChanged{ID: "tool_1", Title: "Grep", Input: input})

	index.saw(protocol.Event{Type: protocol.EventToolChanged, Data: data})

	if len(index.queued) != 0 {
		t.Errorf("queued %v", index.queued)
	}
}

func TestMemoriesPastTheWaitingLimitAreReportedAsDropped(t *testing.T) {
	index, dir, _ := indexedFailing(t, 1, aboutUploads("delivery/upload-retries", false))
	for i := range maxUnrecorded {
		index.unrecorded = append(index.unrecorded, fmt.Sprintf("delivery/memory-%d", 100+i))
	}
	var dropped []string
	index.dropped = func(keys []string) { dropped = keys }

	index.touched(context.Background(), []string{filepath.Join(dir, "api/src/uploads/retry.ts")})

	if len(index.unrecorded) != maxUnrecorded || len(dropped) != 1 {
		t.Errorf("kept %d, dropped %v", len(index.unrecorded), dropped)
	}
}

func TestAMemoryRememberedWithAMangledPathReachesTheFileItIsAbout(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "api", "src", "uploads"), 0o755); err != nil {
		t.Fatal(err)
	}
	memory := aboutUploads("upload-retries", false)
	memory.Paths = []string{"repositories/acme/api/src/uploads"}
	index := newPathMemories(dir, []protocol.Checkout{{Remote: "https://github.com/acme/api.git", Path: "api"}}, []protocol.MemoryFile{memory}, nil)

	note := index.touched(context.Background(), []string{filepath.Join(dir, "api/src/uploads/retry.ts")})

	if !strings.Contains(note, "**upload-retries**") {
		t.Errorf("the note said %q", note)
	}
}

func TestTheNoteShowsTheMemoryWithoutItsFrontmatter(t *testing.T) {
	for content, want := range map[string]string{
		"---\nrepository: acme/api\npaths:\n  - src/uploads\n---\nUploads retry\nin the request.\n": "Uploads retry in the request.",
		"Uploads retry in the request.\n":                          "Uploads retry in the request.",
		"---\r\nrepository: acme/api\r\n---\r\nUploads retry.\r\n": "Uploads retry.",
		"--- a rule\nUploads retry.\n":                             "--- a rule Uploads retry.",
	} {
		if got := memoryTextOf(content); got != want {
			t.Errorf("%q read as %q", content, got)
		}
	}
}
