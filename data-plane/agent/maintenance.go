package agent

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"usespotlight.ai/data-plane/protocol"
)

var defaultBases = []string{"origin/HEAD", "origin/main", "origin/master"}

func maintenanceCmd(args []string, out io.Writer) error {
	if len(args) == 0 {
		return fmt.Errorf("say which command\n%s", maintenanceCheckHelp.Synopsis())
	}

	switch args[0] {
	case "check":
		return maintenanceCheck(args[1:], out)
	default:
		return fmt.Errorf("no command %q", "maintenance "+args[0])
	}
}

func maintenanceCheck(args []string, out io.Writer) error {
	flags := flag.NewFlagSet("maintenance check", flag.ContinueOnError)
	flags.SetOutput(io.Discard)

	var overlays paths
	flags.Var(&overlays, "overlay", "a file or folder of the new check")
	base := flags.String("base", "", "where the task branch began")

	marker := slices.Index(args, "--")
	if marker < 0 {
		return fmt.Errorf("put the command after --\n%s", maintenanceCheckHelp.Synopsis())
	}
	if err := flags.Parse(args[:marker]); err != nil {
		return fmt.Errorf("%v\n%s", err, maintenanceCheckHelp.Synopsis())
	}
	if flags.NArg() > 0 {
		return fmt.Errorf("put the command after --, not %q before it\n%s", flags.Arg(0), maintenanceCheckHelp.Synopsis())
	}
	command := args[marker+1:]
	if len(command) == 0 {
		return fmt.Errorf("say which command to run after --\n%s", maintenanceCheckHelp.Synopsis())
	}

	endpoint, token := os.Getenv(protocol.AgentAPIURLVar), os.Getenv(protocol.AgentAPITokenVar)
	if endpoint == "" || token == "" {
		return fmt.Errorf("no run to check from: spotlight runs inside a Spotlight workspace")
	}
	endpoint = strings.TrimSuffix(endpoint, "/")

	answered, err := get(endpoint+protocol.AgentAPIMaintenanceCorrectionsPath, token)
	if err != nil {
		return err
	}
	var task protocol.MaintenanceCorrections
	if err := json.Unmarshal([]byte(answered), &task); err != nil {
		return fmt.Errorf("Spotlight answered with %q", answered)
	}

	here, err := os.Getwd()
	if err != nil {
		return err
	}

	checker := &maintenanceChecker{
		here:     here,
		command:  command,
		overlays: overlays,
		base:     *base,
		setups:   task.Setups,
		clones:   map[string]string{},
	}
	results, err := checker.check(task.Corrections)
	if err != nil {
		return err
	}
	commits := checker.commits()

	body, err := json.Marshal(protocol.MaintenanceCheck{Command: shellLine(command), Results: results, Commits: commits})
	if err != nil {
		return err
	}
	recorded, err := post(endpoint+protocol.AgentAPIMaintenanceChecksPath, token, body)
	if err != nil {
		return err
	}
	var totals protocol.MaintenanceCheckAnswer
	if err := json.Unmarshal([]byte(recorded), &totals); err != nil {
		return fmt.Errorf("Spotlight answered with %q", recorded)
	}

	fmt.Fprint(out, checkSummary(task, command, results, totals))
	fmt.Fprint(out, commitsNote(checker.used(), commits, len(overlays) > 0))

	return nil
}

// commits names, for each corrected repository the check used, the commit it ran on: HEAD, when nothing in the clone was uncommitted before the check ran. A check with --overlay or with uncommitted changes ran on no commit, so it shows nothing about a pull request's head.
func (c *maintenanceChecker) commits() []protocol.MaintenanceCommit {
	commits := []protocol.MaintenanceCommit{}
	if len(c.overlays) > 0 {
		return commits
	}

	for _, repository := range c.used() {
		if head, ok := c.committed[repository]; ok {
			commits = append(commits, protocol.MaintenanceCommit{Repository: repository, Commit: head})
		}
	}

	return commits
}

// noteCommitted keeps the HEAD of each clone with nothing uncommitted, read before the check command runs: files the command writes into a clone, such as a cache or a build output, are not the agent's changes.
func (c *maintenanceChecker) noteCommitted() {
	c.committed = map[string]string{}
	for repository, clone := range c.clones {
		status, err := gitOutput(clone, "status", "--porcelain", "--untracked-files=normal")
		if err != nil || len(bytes.TrimSpace(status)) > 0 {
			continue
		}
		head, err := gitText(clone, "rev-parse", "HEAD")
		if err != nil {
			continue
		}
		c.committed[repository] = head
	}
}

func (c *maintenanceChecker) used() []string {
	repositories := make([]string, 0, len(c.clones))
	for repository := range c.clones {
		repositories = append(repositories, repository)
	}
	slices.Sort(repositories)

	return repositories
}

func commitsNote(used []string, commits []protocol.MaintenanceCommit, overlaid bool) string {
	if len(used) == 0 {
		return ""
	}

	var written strings.Builder
	for _, each := range commits {
		fmt.Fprintf(&written, "Ran on commit %s of %s: Spotlight shows this check on the pull request while that commit is its head.\n", short(each.Commit), each.Repository)
	}
	if overlaid {
		written.WriteString("Ran with --overlay, so on no commit: the pull request shows no History check until you run it again without --overlay on the committed fix.\n")
	} else if len(commits) < len(used) {
		written.WriteString("Ran on uncommitted changes, so on no commit: commit the fix and run the check again, or the pull request shows no History check.\n")
	}

	return written.String()
}

type maintenanceChecker struct {
	here      string
	command   []string
	overlays  []string
	base      string
	setups    map[string]string
	clones    map[string]string
	committed map[string]string
}

type checkable struct {
	correction protocol.MaintenanceCorrection
	repository string
	clone      string
	paths      []string
}

type overlay struct {
	write  []string
	remove []string
}

func (c *maintenanceChecker) check(corrections []protocol.MaintenanceCorrection) ([]protocol.MaintenanceResult, error) {
	results := make([]protocol.MaintenanceResult, len(corrections))
	var pending []int
	found := make([]checkable, len(corrections))
	named := map[string][]string{}
	var checkedClones, uncheckedClones []string

	for at, correction := range corrections {
		repository, before, after := given(correction.Repository), given(correction.Before), given(correction.After)
		if repository == "" || before == "" || after == "" {
			results[at] = protocol.MaintenanceResult{
				CorrectionID: correction.ID, Outcome: protocol.MaintenanceNotCheckable, Paths: correctedPath(correction),
			}
			if repository != "" {
				if clone, err := c.clone(repository); err == nil {
					uncheckedClones = append(uncheckedClones, clone)
				}
			}
			continue
		}

		clone, err := c.clone(repository)
		if err != nil {
			return nil, err
		}
		for _, commit := range []string{before, after} {
			if err := haveCommit(clone, commit); err != nil {
				return nil, err
			}
		}

		corrected := correctedPath(correction)
		if len(corrected) == 0 {
			changed, err := gitOutput(clone, "diff", "--name-only", "--no-renames", "-z", before, after)
			if err != nil {
				return nil, err
			}
			corrected = nulSeparated(changed)
		}

		found[at] = checkable{correction: correction, repository: repository, clone: clone, paths: corrected}
		checkedClones = append(checkedClones, clone)
		named[repository] = append(named[repository], corrected...)
		pending = append(pending, at)
	}

	c.noteCommitted()

	overlaid := map[string]overlay{}
	for _, at := range pending {
		each := found[at]
		if _, done := overlaid[each.repository]; done {
			continue
		}
		files, err := c.overlayOf(each.clone, named[each.repository])
		if err != nil {
			return nil, err
		}
		overlaid[each.repository] = files
	}
	if len(checkedClones) == 0 {
		checkedClones = uncheckedClones
	}
	if err := c.overlaysUsed(checkedClones); err != nil {
		return nil, err
	}

	for _, at := range pending {
		result, err := c.checkOne(found[at], overlaid[found[at].repository])
		if err != nil {
			return nil, err
		}
		results[at] = result
	}

	for at := range results {
		results[at].Paths, results[at].PathsOmitted = protocol.MaintenanceReportedPaths(results[at].Paths)
	}

	return results, nil
}

func (c *maintenanceChecker) checkOne(each checkable, files overlay) (protocol.MaintenanceResult, error) {
	trees, err := os.MkdirTemp("", "spotlight-maintenance-")
	if err != nil {
		return protocol.MaintenanceResult{}, err
	}
	defer os.RemoveAll(trees)

	found := map[string][]string{}
	for _, side := range []string{"before", "after"} {
		commit := given(each.correction.Before)
		if side == "after" {
			commit = given(each.correction.After)
		}

		newly, err := c.newFailures(each, files, filepath.Join(trees, side), commit)
		if err != nil {
			return protocol.MaintenanceResult{}, err
		}
		found[side] = newly
	}

	result := protocol.MaintenanceResult{CorrectionID: each.correction.ID}
	switch {
	case len(found["after"]) > 0:
		result.Outcome, result.Paths = protocol.MaintenanceTooWide, found["after"]
	case len(found["before"]) > 0:
		result.Outcome, result.Paths = protocol.MaintenanceCaught, found["before"]
	default:
		result.Outcome, result.Paths = protocol.MaintenanceMissed, each.paths
	}

	return result, nil
}

func (c *maintenanceChecker) newFailures(each checkable, files overlay, tree, commit string) ([]string, error) {
	if _, err := gitOutput(each.clone, "worktree", "add", "--detach", tree, commit); err != nil {
		return nil, err
	}
	defer func() {
		_, _ = gitOutput(each.clone, "worktree", "remove", "--force", tree)
		_, _ = gitOutput(each.clone, "worktree", "prune")
	}()

	if setup := strings.TrimSpace(c.setups[each.repository]); setup != "" {
		ran := exec.Command("sh", "-c", setup)
		ran.Dir = tree
		if output, err := ran.CombinedOutput(); err != nil {
			return nil, fmt.Errorf("the setup of %s failed at %s: %v\n%s", each.repository, short(commit), err, tail(output))
		}
	}

	baseline, err := c.failures(tree, each.paths)
	if err != nil {
		return nil, err
	}

	if err := apply(files, each.clone, tree); err != nil {
		return nil, err
	}

	overlaid, err := c.failures(tree, each.paths)
	if err != nil {
		return nil, err
	}

	newly := []string{}
	for _, failed := range overlaid {
		if !slices.Contains(baseline, failed) {
			newly = append(newly, failed)
		}
	}

	return newly, nil
}

func (c *maintenanceChecker) failures(tree string, candidates []string) ([]string, error) {
	ran := exec.Command(c.command[0], c.command[1:]...)
	ran.Dir = tree
	var output bytes.Buffer
	ran.Stdout, ran.Stderr = &output, &output

	err := ran.Run()
	var exited *exec.ExitError
	switch {
	case err == nil:
		return nil, nil
	case !errors.As(err, &exited):
		return nil, fmt.Errorf("run %s: %w", shellLine(c.command), err)
	}

	listed, err := gitOutput(tree, "ls-files", "--cached", "--others", "--exclude-standard", "-z")
	if err != nil {
		return nil, err
	}
	files := strings.Split(strings.TrimRight(string(listed), "\x00"), "\x00")

	failed := []string{}
	for _, candidate := range candidates {
		if mentionsAnyOf(output.String(), candidate, files) {
			failed = append(failed, candidate)
		}
	}

	return failed, nil
}

func mentionsAnyOf(output, file string, files []string) bool {
	for _, each := range unambiguousForms(file, files) {
		if mentions(output, each) {
			return true
		}
	}

	return false
}

func unambiguousForms(file string, files []string) []string {
	forms := []string{file}
	for _, suffix := range relativeForms(file)[1:] {
		if endingIn(files, suffix) == 1 {
			forms = append(forms, suffix)
		}
	}

	return forms
}

func endingIn(files []string, suffix string) int {
	count := 0
	for _, each := range files {
		if each == suffix || strings.HasSuffix(each, "/"+suffix) {
			count++
		}
	}

	return count
}

func relativeForms(file string) []string {
	forms := []string{file}
	for rest := file; ; {
		slash := strings.IndexByte(rest, '/')
		if slash < 0 {
			return forms
		}
		rest = rest[slash+1:]
		if !strings.Contains(rest, "/") {
			return forms
		}
		forms = append(forms, rest)
	}
}

func mentions(output, file string) bool {
	for from := 0; ; {
		at := strings.Index(output[from:], file)
		if at < 0 {
			return false
		}
		at += from
		end := at + len(file)
		if (at == 0 || !pathRune(output[at-1], true)) && (end == len(output) || !continues(output[end:])) {
			return true
		}
		from = at + 1
	}
}

func continues(rest string) bool {
	if rest[0] == '.' {
		return len(rest) > 1 && pathRune(rest[1], false)
	}

	return pathRune(rest[0], false) || rest[0] == '/'
}

func pathRune(each byte, before bool) bool {
	switch {
	case each >= 'a' && each <= 'z', each >= 'A' && each <= 'Z', each >= '0' && each <= '9':
		return true
	case each == '_' || each == '-':
		return true
	case each == '.':
		return before
	}

	return false
}

func (c *maintenanceChecker) clone(repository string) (string, error) {
	if found, ok := c.clones[repository]; ok {
		return found, nil
	}

	name := strings.TrimSuffix(path.Base(repository), ".git")
	var candidates []string
	if toplevel, err := gitText(c.here, "rev-parse", "--show-toplevel"); err == nil {
		if filepath.Base(toplevel) == name {
			c.clones[repository] = toplevel
			return toplevel, nil
		}
		candidates = append(candidates, filepath.Join(filepath.Dir(toplevel), name))
	}
	candidates = append([]string{filepath.Join(c.here, name)}, candidates...)

	for _, candidate := range candidates {
		if isToplevel(candidate) {
			c.clones[repository] = candidate
			return candidate, nil
		}
	}

	return "", fmt.Errorf("find the clone of %s: no git repository at %s", repository, strings.Join(candidates, " or "))
}

func isToplevel(dir string) bool {
	toplevel, err := gitText(dir, "rev-parse", "--show-toplevel")
	if err != nil {
		return false
	}
	resolved, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return false
	}
	actual, err := filepath.EvalSymlinks(toplevel)

	return err == nil && actual == resolved
}

func haveCommit(clone, commit string) error {
	if _, err := gitOutput(clone, "cat-file", "-e", commit+"^{commit}"); err == nil {
		return nil
	}
	if _, err := gitOutput(clone, "fetch", "--quiet", "origin", commit); err != nil {
		return fmt.Errorf("find commit %s in %s: %w", short(commit), clone, err)
	}

	return nil
}

func (c *maintenanceChecker) overlayOf(clone string, corrected []string) (overlay, error) {
	if len(c.overlays) > 0 {
		return c.namedOverlay(clone)
	}

	base, err := c.baseOf(clone)
	if err != nil {
		return overlay{}, err
	}

	changed, err := gitOutput(clone, "diff", "--name-status", "--no-renames", "-z", base)
	if err != nil {
		return overlay{}, err
	}
	untracked, err := gitOutput(clone, "ls-files", "--others", "--exclude-standard", "-z")
	if err != nil {
		return overlay{}, err
	}

	var files overlay
	fields := nulSeparated(changed)
	for at := 0; at+1 < len(fields); at += 2 {
		status, file := fields[at], fields[at+1]
		if slices.Contains(corrected, file) {
			continue
		}
		if strings.HasPrefix(status, "D") {
			files.remove = append(files.remove, file)
		} else {
			files.write = append(files.write, file)
		}
	}
	for _, file := range nulSeparated(untracked) {
		if !slices.Contains(corrected, file) {
			files.write = append(files.write, file)
		}
	}

	return files, nil
}

func (c *maintenanceChecker) namedOverlay(clone string) (overlay, error) {
	var files overlay
	for _, named := range c.overlays {
		absolute := named
		if !filepath.IsAbs(absolute) {
			absolute = filepath.Join(c.here, named)
		}
		relative, ok := inside(clone, absolute)
		if !ok {
			continue
		}

		info, err := os.Stat(absolute)
		if err != nil {
			return overlay{}, fmt.Errorf("--overlay %s: %w", named, err)
		}
		if !info.IsDir() {
			files.write = append(files.write, relative)
			continue
		}

		err = filepath.WalkDir(absolute, func(walked string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if entry.IsDir() && entry.Name() == ".git" {
				return filepath.SkipDir
			}
			if entry.Type().IsRegular() {
				file, _ := inside(clone, walked)
				files.write = append(files.write, file)
			}
			return nil
		})
		if err != nil {
			return overlay{}, fmt.Errorf("--overlay %s: %w", named, err)
		}
	}

	return files, nil
}

func (c *maintenanceChecker) overlaysUsed(clones []string) error {
	if len(clones) == 0 {
		return nil
	}
	for _, named := range c.overlays {
		absolute := named
		if !filepath.IsAbs(absolute) {
			absolute = filepath.Join(c.here, named)
		}
		used := false
		for _, clone := range clones {
			if _, ok := inside(clone, absolute); ok {
				used = true
			}
		}
		if !used {
			return fmt.Errorf("--overlay %s is outside the clones of the corrected repositories", named)
		}
	}

	return nil
}

func inside(clone, absolute string) (string, bool) {
	roots, files := []string{filepath.Clean(clone)}, []string{filepath.Clean(absolute)}
	if resolved, err := filepath.EvalSymlinks(clone); err == nil {
		roots = append(roots, resolved)
	}
	if resolved, err := filepath.EvalSymlinks(absolute); err == nil {
		files = append(files, resolved)
	}

	for _, root := range roots {
		for _, file := range files {
			relative, err := filepath.Rel(root, file)
			if err == nil && relative != "." && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
				return filepath.ToSlash(relative), true
			}
		}
	}

	return "", false
}

func (c *maintenanceChecker) baseOf(clone string) (string, error) {
	if c.base != "" {
		base, err := gitText(clone, "merge-base", "HEAD", c.base)
		if err != nil {
			return "", fmt.Errorf("find where the branch in %s began from %s: %w", clone, c.base, err)
		}
		return base, nil
	}

	for _, candidate := range defaultBases {
		if base, err := gitText(clone, "merge-base", "HEAD", candidate); err == nil {
			return base, nil
		}
	}

	return "", fmt.Errorf("find where the branch in %s began: none of %s is there; name it with --base", clone, strings.Join(defaultBases, ", "))
}

func apply(files overlay, clone, tree string) error {
	for _, file := range files.write {
		from := filepath.Join(clone, filepath.FromSlash(file))
		info, err := os.Stat(from)
		if err != nil {
			return fmt.Errorf("copy %s onto the old code: %w", file, err)
		}
		data, err := os.ReadFile(from)
		if err != nil {
			return fmt.Errorf("copy %s onto the old code: %w", file, err)
		}
		to := filepath.Join(tree, filepath.FromSlash(file))
		if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
			return fmt.Errorf("copy %s onto the old code: %w", file, err)
		}
		if err := os.WriteFile(to, data, info.Mode().Perm()); err != nil {
			return fmt.Errorf("copy %s onto the old code: %w", file, err)
		}
		if err := os.Chmod(to, info.Mode().Perm()); err != nil {
			return fmt.Errorf("copy %s onto the old code: %w", file, err)
		}
	}

	for _, file := range files.remove {
		if err := os.Remove(filepath.Join(tree, filepath.FromSlash(file))); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return fmt.Errorf("remove %s from the old code: %w", file, err)
		}
	}

	return nil
}

func gitOutput(dir string, args ...string) ([]byte, error) {
	command := exec.Command("git", append([]string{"-C", dir}, args...)...)
	var stdout, stderr bytes.Buffer
	command.Stdout, command.Stderr = &stdout, &stderr

	if err := command.Run(); err != nil {
		return nil, fmt.Errorf("git %s: %v: %s", strings.Join(args, " "), err, strings.TrimSpace(stderr.String()))
	}

	return stdout.Bytes(), nil
}

func gitText(dir string, args ...string) (string, error) {
	output, err := gitOutput(dir, args...)
	return strings.TrimSpace(string(output)), err
}

func nulSeparated(output []byte) []string {
	var fields []string
	for _, field := range strings.Split(string(output), "\x00") {
		if field != "" {
			fields = append(fields, field)
		}
	}

	return fields
}

func correctedPath(correction protocol.MaintenanceCorrection) []string {
	if file := strings.TrimPrefix(given(correction.Path), "./"); file != "" {
		return []string{file}
	}

	return []string{}
}

func given(value *string) string {
	if value == nil {
		return ""
	}

	return strings.TrimSpace(*value)
}

func tail(output []byte) string {
	lines := strings.Split(strings.TrimSpace(string(output)), "\n")
	if len(lines) > 20 {
		lines = lines[len(lines)-20:]
	}

	return strings.Join(lines, "\n")
}

func shellLine(command []string) string {
	quoted := make([]string, 0, len(command))
	for _, word := range command {
		quoted = append(quoted, shellWord(word))
	}

	return strings.Join(quoted, " ")
}

func shellWord(word string) string {
	if word != "" && strings.Trim(word, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_./:=@%+-,") == "" {
		return word
	}

	return "'" + strings.ReplaceAll(word, "'", `'\''`) + "'"
}

var uncheckableWords = map[string]string{
	protocol.MaintenanceUncheckableMessage:           "a message names no commits",
	protocol.MaintenanceUncheckableRevert:            "a revert names no fixed commit",
	protocol.MaintenanceUncheckableAwaitingAgentPush: "the agent pushed no commit after the review comment yet",
	protocol.MaintenanceUncheckableUnknownReviewed:   "Spotlight did not record which commit the review comment was on",
}

// uncheckableReason says why a correction is not checkable: the reason Spotlight gives, else what is missing.
func uncheckableReason(correction protocol.MaintenanceCorrection) string {
	if reason := given(correction.Uncheckable); reason != "" {
		if words, known := uncheckableWords[reason]; known {
			return words
		}

		return reason
	}

	if given(correction.Repository) == "" {
		return "it names no repository"
	}

	return "it has no pair of commits, before and after the fix"
}

var outcomeWords = map[string]string{
	protocol.MaintenanceCaught:       "Caught",
	protocol.MaintenanceMissed:       "Missed",
	protocol.MaintenanceTooWide:      "Too wide",
	protocol.MaintenanceNotCheckable: "Not checkable",
}

const nothingChecked = "\nThe check could check none of the corrections, so this result shows nothing about your change. " +
	"Do not report it as passed. Show in another way that your change removes the cause, and say in your hand-over note what you ran and what it showed.\n"

func checkSummary(
	task protocol.MaintenanceCorrections, command []string, results []protocol.MaintenanceResult, totals protocol.MaintenanceCheckAnswer,
) string {
	var written strings.Builder

	fmt.Fprintf(&written, "Checked %d %s with `%s`", len(results), plural(len(results), "correction", "corrections"), shellLine(command))
	if summary := strings.TrimSpace(task.Summary); summary != "" {
		fmt.Fprintf(&written, " for the pattern %q", flat(summary))
	}
	written.WriteString(":\n\n")

	for at, result := range results {
		correction := task.Corrections[at]
		fmt.Fprintf(&written, "- %s", outcomeWords[result.Outcome])
		if result.Outcome == protocol.MaintenanceNotCheckable {
			fmt.Fprintf(&written, " (%s)", uncheckableReason(correction))
		}
		if repository := given(correction.Repository); repository != "" {
			fmt.Fprintf(&written, " in %s", repository)
		}
		if len(result.Paths) > 0 {
			fmt.Fprintf(&written, " at %s", strings.Join(result.Paths, ", "))
		}
		if result.PathsOmitted > 0 {
			fmt.Fprintf(&written, " and %d more", result.PathsOmitted)
		}
		if first := firstLine(given(correction.Text)); first != "" {
			fmt.Fprintf(&written, ": %s", first)
		}
		written.WriteString("\n")
	}

	fmt.Fprintf(&written, "\nCaught %d, missed %d, too wide %d, not checkable %d.\n",
		totals.Caught, totals.Missed, totals.TooWide, totals.NotCheckable)
	if totals.Caught+totals.Missed+totals.TooWide == 0 {
		written.WriteString(nothingChecked)
	}

	return written.String()
}
