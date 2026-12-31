package agent

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"usespotlight.ai/data-plane/protocol"
)

var scopes = []string{"team", "line", "station"}

type paths []string

func (p *paths) String() string { return strings.Join(*p, ", ") }

func (p *paths) Set(value string) error {
	*p = append(*p, value)
	return nil
}

func recallRequest(words string) protocol.RecallRequest {
	if strings.Contains(words, "/") && protocol.IsMemoryKey(words) {
		return protocol.RecallRequest{Key: words}
	}

	return protocol.RecallRequest{Words: words}
}

func recall(args []string, out io.Writer) error {
	words := strings.TrimSpace(strings.Join(args, " "))
	if words == "" {
		return fmt.Errorf("say what to look for\n%s", recallHelp.Synopsis())
	}

	answered, err := memoryCall(protocol.AgentAPIRecallPath, recallRequest(words), "recall")
	if err != nil {
		return err
	}

	var found []protocol.Memory
	if err := json.Unmarshal([]byte(answered), &found); err == nil {
		if len(found) == 0 {
			fmt.Fprintf(out, "The team remembers nothing about %q. Try other words.\n", words)
			return nil
		}

		for _, memory := range found {
			fmt.Fprint(out, inBrief(memory))
			fmt.Fprintln(out)
		}
		fmt.Fprintln(out, "Read one in full with: spotlight recall <key>")
		return nil
	}

	var memory protocol.Memory
	if err := json.Unmarshal([]byte(answered), &memory); err != nil || memory.Key == "" {
		return fmt.Errorf("Spotlight answered with %q", answered)
	}

	fmt.Fprint(out, inFull(memory))
	return nil
}

func remember(args []string, in io.Reader, out io.Writer) error {
	flags := flag.NewFlagSet("remember", flag.ContinueOnError)
	flags.SetOutput(io.Discard)

	body := flags.String("body", "", "what to remember")
	scope := flags.String("scope", "", "where it applies: team, line or station")
	var about paths
	flags.Var(&about, "path", "a file or folder it is about")
	answer := flags.String("answer", "", "the person's answer that it rests on")
	replaces := flags.String("replaces", "", "the memory that it takes the place of")
	var beside repeated
	flags.Var(&beside, "beside", "a memory about something alike that stays true")

	if err := flags.Parse(args); err != nil {
		return fmt.Errorf("%v\n%s", err, rememberHelp.Synopsis())
	}
	if flags.NArg() > 0 {
		return fmt.Errorf("put everything in flags, not %q\n%s", flags.Arg(0), rememberHelp.Synopsis())
	}

	where := strings.TrimSpace(*scope)
	if where != "" && !slices.Contains(scopes, where) {
		return fmt.Errorf("--scope is team, line or station, not %q\n%s", where, rememberHelp.Synopsis())
	}

	from := strings.TrimSpace(*answer)
	if from == "" && (*replaces != "" || len(beside) > 0) {
		return fmt.Errorf("--replaces and --beside need --answer\n%s", rememberHelp.Synopsis())
	}
	for _, key := range append(slices.Clone(beside), *replaces) {
		if key != "" && !protocol.IsMemoryKey(key) {
			return fmt.Errorf("name a memory by its key, like delivery/upload-retries, not %q\n%s", key, rememberHelp.Synopsis())
		}
	}

	memory, err := prose(*body, in)
	if err != nil {
		return fmt.Errorf("read the memory: %w", err)
	}
	if memory == "" {
		return fmt.Errorf("--body is required\n%s", rememberHelp.Synopsis())
	}

	absolute := make([]string, 0, len(about))
	for _, each := range about {
		resolved, err := filepath.Abs(each)
		if err != nil {
			return fmt.Errorf("find %s: %w", each, err)
		}
		absolute = append(absolute, resolved)
	}

	cwd, _ := os.Getwd()
	answered, err := memoryCall(protocol.AgentAPIRememberPath, protocol.RememberRequest{
		Body:     memory,
		Scope:    where,
		Paths:    absolute,
		Cwd:      cwd,
		Answer:   from,
		Replaces: *replaces,
		Beside:   beside,
	}, "remember")
	if err != nil {
		return err
	}

	var proposed protocol.ProposedMemory
	if err := json.Unmarshal([]byte(answered), &proposed); err != nil {
		return fmt.Errorf("Spotlight answered with %q", answered)
	}

	if proposed.Replaces != "" {
		fmt.Fprintf(out, "Proposed to forget %s, which the new memory replaces.\n", proposed.Replaces)
	}
	fmt.Fprintf(out, "Proposed %s for the %s: %s\n", proposed.Draft.Key, appliesTo(proposed.Scope, proposed.Repository, proposed.Paths), flat(proposed.Body))
	if into := pullRequestRepository(proposed.Draft); into != "" {
		fmt.Fprintf(out, "It waits in the inbox. A person chooses Remember or Dismiss before it goes into a pull request in %s. Later runs get the memory when a person merges it.\n", into)
	} else {
		fmt.Fprintln(out, "It waits in the inbox. A person chooses Remember or Dismiss. Later runs get the memory when a person adds it to the team's memory set.")
	}

	return nil
}

func forget(args []string, in io.Reader, out io.Writer) error {
	flags := flag.NewFlagSet("forget", flag.ContinueOnError)
	flags.SetOutput(io.Discard)

	because := flags.String("because", "", "why the memory is wrong")
	answer := flags.String("answer", "", "the person's answer that it rests on")

	key, rest := "", args
	if len(rest) > 0 && !strings.HasPrefix(rest[0], "-") {
		key, rest = rest[0], rest[1:]
	}
	if err := flags.Parse(rest); err != nil {
		return fmt.Errorf("%v\n%s", err, forgetHelp.Synopsis())
	}
	if key == "" && flags.NArg() > 0 {
		key = flags.Arg(0)
	} else if flags.NArg() > 0 {
		return fmt.Errorf("name one memory, not %q\n%s", flags.Arg(0), forgetHelp.Synopsis())
	}

	if !protocol.IsMemoryKey(key) {
		return fmt.Errorf("say which memory by its key, like delivery/upload-retries\n%s", forgetHelp.Synopsis())
	}

	reason, err := prose(*because, in)
	if err != nil {
		return fmt.Errorf("read the reason: %w", err)
	}
	if reason == "" {
		return fmt.Errorf("--because is required\n%s", forgetHelp.Synopsis())
	}

	answered, err := memoryCall(protocol.AgentAPIForgetPath, protocol.ForgetRequest{Key: key, Because: reason, Answer: strings.TrimSpace(*answer)}, "forget")
	if err != nil {
		return err
	}

	var proposed protocol.ProposedMemory
	if err := json.Unmarshal([]byte(answered), &proposed); err != nil {
		return fmt.Errorf("Spotlight answered with %q", answered)
	}

	fmt.Fprintf(out, "Proposed to forget %s: %s\n", key, flat(proposed.Body))
	if into := pullRequestRepository(proposed.Draft); into != "" {
		fmt.Fprintf(out, "It waits in the inbox. A person chooses Forget or Dismiss before it goes into a pull request in %s that deletes its file. The team keeps the memory until a person merges it.\n", into)
	} else {
		fmt.Fprintln(out, "It waits in the inbox. A person chooses Forget or Dismiss. The team keeps the memory until a person removes it from the team's memory set.")
	}

	return nil
}

func memoryCall(path string, payload any, doing string) (string, error) {
	endpoint, token := os.Getenv(protocol.AgentAPIURLVar), os.Getenv(protocol.AgentAPITokenVar)
	if endpoint == "" || token == "" {
		return "", fmt.Errorf("no run to %s from: spotlight runs inside a Spotlight workspace", doing)
	}

	body, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}

	return post(strings.TrimSuffix(endpoint, "/")+path, token, body)
}

func inBrief(memory protocol.Memory) string {
	return fmt.Sprintf(
		"%s\n  %s\n  Applies to the %s.\n",
		memory.Key, flat(memory.Body), appliesTo(memory.Scope, memory.Repository, memory.Paths),
	)
}

func inFull(memory protocol.Memory) string {
	var shown strings.Builder

	fmt.Fprintf(&shown, "%s\n\n%s\n\n", memory.Key, strings.TrimSpace(memory.Body))
	fmt.Fprintf(&shown, "Applies to the %s.\n", appliesTo(memory.Scope, memory.Repository, memory.Paths))
	if memory.StoodUntil != nil {
		fmt.Fprintf(&shown, "It stood from %s until %s.\n", day(memory.StoodFrom), day(*memory.StoodUntil))
	} else {
		fmt.Fprintf(&shown, "It stands since %s.\n", day(memory.StoodFrom))
	}
	fmt.Fprintf(&shown, "Its file is %s/%s.md.\n", memoryFolder, memory.Key)

	return shown.String()
}

const memoryFolder = ".spotlight/memory"

func pullRequestRepository(draft protocol.MemoryDraft) string {
	if !draft.Writable || draft.Folder == nil {
		return ""
	}

	return draft.Folder.Repository
}

func appliesTo(scope string, repository *string, about []string) string {
	where := scope
	if repository != nil && *repository != "" {
		where += ", in " + *repository
		if len(about) > 0 {
			where += " at " + strings.Join(about, ", ")
		}
	}

	return where
}

func day(at string) string {
	if len(at) >= 10 {
		return at[:10]
	}

	return at
}

func flat(text string) string {
	return strings.Join(strings.Fields(text), " ")
}

type toolHook struct {
	Cwd       string          `json:"cwd"`
	ToolInput json.RawMessage `json:"tool_input"`
}

func hook(args []string, in io.Reader, out io.Writer) error {
	if len(args) != 1 || args[0] != "post-tool-use" {
		return fmt.Errorf("say which hook: post-tool-use\n%s", hookHelp.Synopsis())
	}

	raw, err := io.ReadAll(io.LimitReader(in, 8<<20))
	if err != nil {
		return nil
	}

	used := usedPaths(raw)
	if len(used) == 0 {
		return nil
	}

	answered, err := memoryCall(protocol.AgentAPITouchedPath, protocol.TouchedRequest{Paths: used}, "show what the team remembers")
	if err != nil {
		return nil
	}

	var touched protocol.TouchedAnswer
	if json.Unmarshal([]byte(answered), &touched) != nil || touched.Context == "" {
		return nil
	}

	return json.NewEncoder(out).Encode(map[string]any{
		"hookSpecificOutput": map[string]string{
			"hookEventName":     "PostToolUse",
			"additionalContext": touched.Context,
		},
	})
}

func usedPaths(raw []byte) []string {
	var called toolHook
	if json.Unmarshal(raw, &called) != nil {
		return nil
	}

	found := []string{}
	var input map[string]json.RawMessage
	if json.Unmarshal(called.ToolInput, &input) == nil {
		for _, key := range []string{"file_path", "path", "notebook_path"} {
			var value string
			if json.Unmarshal(input[key], &value) == nil && value != "" {
				found = append(found, value)
			}
		}
	}

	used := make([]string, 0, len(found))
	for _, each := range found {
		if !filepath.IsAbs(each) && called.Cwd != "" {
			each = filepath.Join(called.Cwd, each)
		}
		used = append(used, each)
	}

	return used
}
