package gitproxy

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// ListsFilesHeader tells the control plane that this runner says which files a push changes. Only the runner sets it.
const ListsFilesHeader = "Spotlight-Lists-Push-Files"

const (
	// listTime is for all branches of a push together, and holds the push for no longer.
	listTime = 20 * time.Second
	// askTime is for one question to the control plane. The second one waits for the hooks of a team.
	askTime    = 30 * time.Second
	answerTime = 5 * time.Minute
	mostAnswer = 1 << 20
)

type pushedRef struct {
	Ref  string `json:"ref"`
	From string `json:"from"`
	To   string `json:"to"`
	// KeepsCommits says that the push drops no commit of the branch, as the runner found out itself.
	KeepsCommits bool `json:"keepsCommits"`
}

// wantedList is a branch with an open pull request whose files the control plane has to know, and the commit its base
// is at.
type wantedList struct {
	Ref  string `json:"ref"`
	Base string `json:"base"`
}

// pushFiles is what one push changes. Files is every file the pull request changes after the push. Adds says whether
// one of them is new in it. Complete is false when the runner could not read them all, or has no one clear answer, and then Adds says nothing.
type pushFiles struct {
	pushedRef
	Files    []string `json:"files"`
	Adds     bool     `json:"adds"`
	Complete bool     `json:"complete"`
}

// told tells the control plane which files a push changes, when it wants to know. It never stops a push: what
// it could not tell, the control plane takes for unknown.
func (p pushTeller) told(ctx context.Context, repository checkout, updates []update, verified []string) {
	refs := make([]pushedRef, 0, len(updates))
	for _, each := range updates {
		if !isNoObject(each.to) {
			refs = append(refs, pushedRef{
				Ref: each.ref, From: each.from, To: each.to, KeepsCommits: slices.Contains(verified, url.QueryEscape(each.ref)),
			})
		}
	}
	if len(refs) == 0 {
		return
	}

	waiting, stop := context.WithTimeout(ctx, answerTime)
	defer stop()
	over, inTime := p.telling.turn(waiting)
	defer over()
	if !inTime {
		slog.Warn("could not say which files a push changes, because other pushes took too long")
		return
	}

	var wanted struct {
		Lists []wantedList `json:"lists"`
	}
	if err := p.asked(ctx, askTime, "wanted", map[string]any{"updates": refs}, &wanted); err != nil {
		slog.Warn("could not ask whether the files of a push are wanted", "error", err)
		return
	}
	if len(wanted.Lists) == 0 {
		return
	}

	if err := p.asked(ctx, answerTime, "files", map[string]any{"pushes": p.listed(ctx, repository, refs, wanted.Lists)}, nil); err != nil {
		slog.Warn("could not say which files a push changes", "error", err)
	}
}

// listed waits for its turn, and gives it back before the control plane is told: that answer can take minutes.
func (p pushTeller) listed(ctx context.Context, repository checkout, refs []pushedRef, wanted []wantedList) []pushFiles {
	ctx, stop := context.WithTimeout(ctx, listTime)
	defer stop()
	over, inTime := p.checking.turn(ctx)
	defer over()

	told := make([]pushFiles, 0, len(wanted))
	for _, each := range wanted {
		at := slices.IndexFunc(refs, func(ref pushedRef) bool { return ref.Ref == each.Ref })
		if at < 0 {
			continue
		}
		files, err := pushFiles{}, errBusy
		if inTime {
			files, err = p.filesOf(ctx, repository, refs[at], each.Base)
		}
		if err != nil {
			slog.Warn("could not list the files of a push", "ref", each.Ref, "error", err)
			files = pushFiles{pushedRef: refs[at], Files: []string{}}
		}
		told = append(told, files)
	}
	return told
}

// pushTeller knows where the control plane takes what a push changes, and where git finds a base it lacks.
type pushTeller struct {
	client *http.Client
	at     string
	token  string
	remote string
	limits listLimits
	// checking is shared with the checks of pushes, as listing files holds memory too.
	checking oneAtATime
	// telling lets one push of a run after the other ask the hooks, so the same push twice at once asks them once.
	telling oneAtATime
}

func (p pushTeller) filesOf(ctx context.Context, repository checkout, push pushedRef, base string) (pushFiles, error) {
	if !sameKindOfID(base, push.To) {
		return pushFiles{}, fmt.Errorf("%q names no commit", base)
	}
	needed := []string{base}
	if !isNoObject(push.From) {
		needed = append(needed, push.From)
	}
	repository, done, err := p.with(ctx, repository, needed)
	if err != nil {
		return pushFiles{}, err
	}
	defer done()

	reading, err := changesIn(ctx, repository, p.limits)
	if err != nil {
		return pushFiles{}, err
	}
	defer reading.close()

	after, clear, err := reading.files(base, push.To)
	if err != nil {
		return pushFiles{}, err
	}
	told := pushFiles{pushedRef: push, Files: make([]string, 0, len(after)), Complete: clear}
	for _, name := range after {
		// A pattern cannot match a name that is no text, so the list counts as one that lacks it.
		if !utf8.ValidString(name) {
			told.Complete = false
			continue
		}
		told.Files = append(told.Files, name)
	}

	var before []string
	if !isNoObject(push.From) {
		if before, clear, err = reading.files(base, push.From); err != nil {
			return pushFiles{}, err
		}
		told.Complete = told.Complete && clear
	}
	told.Adds = slices.ContainsFunc(after, func(name string) bool {
		_, known := slices.BinarySearch(before, name)
		return !known
	})
	return told, nil
}

var anID = regexp.MustCompile(`^(?:[0-9a-f]{40}|[0-9a-f]{64})$`)

func sameKindOfID(one, other string) bool {
	return anID.MatchString(one) && len(one) == len(other)
}

// with gives a view of the checkout that also has some commits. Those the checkout lacks, git fetches as the
// checkout's owner into a folder beside it, so the checkout stays as it is.
func (p pushTeller) with(ctx context.Context, repository checkout, commits []string) (checkout, func(), error) {
	missing := slices.DeleteFunc(slices.Clone(commits), func(id string) bool { return repository.has(ctx, id) })
	if len(missing) == 0 {
		return repository, func() {}, nil
	}

	where, err := repository.git(ctx, "rev-parse", "--path-format=absolute", "--git-path", "objects")
	if err != nil {
		return checkout{}, nil, err
	}
	said, err := saidBy(where)
	if err != nil {
		return checkout{}, nil, fmt.Errorf("find the objects of the checkout: %w", err)
	}
	objects := strings.TrimSpace(said)
	// Git reads a colon or a quote here as part of a list.
	if !filepath.IsAbs(objects) || strings.ContainsAny(objects, "\n:\"") {
		return checkout{}, nil, fmt.Errorf("the objects of the checkout are at %q, which git cannot be told", objects)
	}

	folder, err := os.MkdirTemp("", "spotlight-base-")
	if err != nil {
		return checkout{}, nil, err
	}
	done := func() { _ = os.RemoveAll(folder) }
	if err := repository.gets(folder); err != nil {
		done()
		return checkout{}, nil, err
	}
	repository.env = map[string]string{"GIT_OBJECT_DIRECTORY": folder, "GIT_ALTERNATE_OBJECT_DIRECTORIES": objects}

	fetch, err := repository.git(ctx,
		"-c", "protocol.http.allow=always", "-c", "http.proxy=", "-c", "fetch.recurseSubmodules=false", "-c", "gc.auto=0",
		"-c", "maintenance.auto=false", "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--stdin", p.remote)
	if err != nil {
		done()
		return checkout{}, nil, err
	}
	fetch.Stdin = strings.NewReader(strings.Join(missing, "\n") + "\n")
	if said, err := saidBy(fetch); err != nil {
		done()
		return checkout{}, nil, fmt.Errorf("fetch what the checkout lacks: %w: %s", err, tail(said))
	}
	return repository, done, nil
}

// mostSaid is how much the runner holds of what git prints when it needs no more than a line.
const mostSaid = 64 << 10

// saidBy runs a git command and gives what it printed.
func saidBy(command *exec.Cmd) (string, error) {
	said := &shortText{}
	command.Stdout, command.Stderr = said, said
	err := command.Run()
	return said.text.String(), err
}

type shortText struct{ text strings.Builder }

func (s *shortText) Write(part []byte) (int, error) {
	if s.text.Len()+len(part) > mostSaid {
		return 0, errTooMuch
	}
	return s.text.Write(part)
}

// asked sends a question about a push to the control plane.
func (p pushTeller) asked(ctx context.Context, within time.Duration, what string, question, answer any) error {
	ctx, stop := context.WithTimeout(ctx, within)
	defer stop()
	body, err := json.Marshal(question)
	if err != nil {
		return err
	}
	at, err := url.JoinPath(p.at, "push", what)
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, at, bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Authorization", "Bearer "+p.token)

	answered, err := p.client.Do(request)
	if err != nil {
		return err
	}
	defer func() { _ = answered.Body.Close() }()
	if answered.StatusCode == http.StatusNotFound && answer != nil {
		// An older control plane wants no list.
		return nil
	}
	if answered.StatusCode/100 != 2 {
		return fmt.Errorf("the control plane answered %d", answered.StatusCode)
	}
	if answer == nil {
		return nil
	}
	return json.NewDecoder(io.LimitReader(answered.Body, mostAnswer)).Decode(answer)
}
