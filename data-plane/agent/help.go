package agent

import (
	"strings"

	"usespotlight.ai/data-plane/help"
	"usespotlight.ai/data-plane/protocol"
)

const docs = "agent-commands"

var handoverHelp = help.Command{
	Path:    "handover",
	Summary: "Pass the task to the next station, put it to a person, or close it.",
	Usage:   []string{"spotlight handover --next <station | review | done> [--note <text>] [--suggest done | elsewhere] [--attach <file>]..."},
	Flags: []help.Flag{
		{Name: "next", Value: "<where>", Usage: "Where the task goes. The briefing lists the choices. Required."},
		{Name: "note", Value: "<text>", Usage: "What the next station or person must know. Use - to read standard input."},
		{Name: "suggest", Value: "done | elsewhere", Usage: "With --next review: done gives the person a button to close the task. On a maintenance task, elsewhere says the cause is outside this repository."},
		{Name: "attach", Value: "<file>", Usage: "A file to attach to the note, such as a screenshot. Repeat for more than one, up to 10, each up to 25 MB."},
	},
	Examples: []help.Example{
		{Comment: "Pass the task on", Command: `spotlight handover --next code-review --note "Added retries to the webhook client."`},
		{Comment: "Ask a person, with a long note", Command: "spotlight handover --next review < question.md"},
		{Comment: "Close the task at this station", Command: "spotlight handover --next done"},
		{Comment: "Ask a person, and suggest closing the task", Command: `spotlight handover --next review --suggest done --note "The retry already exists in webhook-client.ts."`},
		{Comment: "On a maintenance task, ask a person, with the cause outside the repository", Command: `spotlight handover --next review --suggest elsewhere --note "The Code Review prompt tells agents to use gh, which has no credentials."`},
		{Comment: "Ask a person, with screenshots", Command: `spotlight handover --next review --note "Added the theme selector." --attach light.png --attach dark.png`},
	},
	Notes: []string{"The run continues until your turn ends. A second handover replaces the first."},
	Docs:  docs + "#spotlight-handover",
}

var replyHelp = help.Command{
	Path:    "reply",
	Summary: "Answer a review comment on the task's pull request.",
	Usage:   []string{"spotlight reply --to <handle> [--body <text>] [--resolve]"},
	Flags: []help.Flag{
		{Name: "to", Value: "<handle>", Usage: "The comment's handle, as c12. The briefing lists them. Required."},
		{Name: "body", Value: "<text>", Usage: "The reply. Without it, the reply is read from standard input."},
		{Name: "resolve", Usage: "Resolve the thread too. A comment on the pull request, not on a line, has no thread: the reply is posted all the same, with a warning."},
	},
	Examples: []help.Example{
		{Command: `spotlight reply --to c12 --body "Renamed, thanks." --resolve`},
		{Command: "spotlight reply --to c14 < answer.md"},
	},
	Docs: docs + "#spotlight-reply",
}

var traceHelp = help.Command{
	Path:    "trace",
	Summary: "Write a task's trace to a JSON file, and print a summary.",
	Usage:   []string{"spotlight trace --task <id> [--out <path>]"},
	Flags: []help.Flag{
		{Name: "task", Value: "<id>", Usage: "The task. Required."},
		{Name: "out", Value: "<path>", Usage: "The file to write. Default: a new file in the temporary directory."},
	},
	Examples: []help.Example{
		{Command: "spotlight trace --task T-142"},
		{Command: "spotlight trace --task T-142 --out trace.json"},
	},
	Notes: []string{"Search the file with your own tools. Do not read it whole."},
	Docs:  docs + "#spotlight-trace",
}

var historyHelp = help.Command{
	Path:    "history",
	Summary: "Write a station's recent runs to files: configs, journals, outcomes and diffs.",
	Usage:   []string{"spotlight history --station <key> [flags]"},
	Flags: []help.Flag{
		{Name: "station", Value: "<key>", Usage: "The station. Required."},
		{Name: "line", Value: "<key>", Usage: "The line. Required if more than one line has the station."},
		{Name: "fingerprint", Value: "<fingerprint>", Usage: "Only runs of this config."},
		{Name: "outcome", Value: "<word>", Usage: "Only runs whose outcome has this word, as failed, merged or checks-failed."},
		{Name: "since", Value: "<date>", Usage: "Only runs queued on or after this date, as 2026-09-01."},
		{Name: "last", Value: "<n>", Usage: "How many runs, newest first. Default: 30. Maximum: 50."},
		{Name: "out", Value: "<dir>", Usage: "The folder to write into. Default: .spotlight/history."},
	},
	Examples: []help.Example{
		{Command: "spotlight history --station code-review"},
		{Comment: "Failed runs since September, then search them", Command: "spotlight history --station code-review --outcome failed --since 2026-09-01"},
		{Command: `grep -r "timeout" .spotlight/history/code-review`},
	},
	Notes: []string{"The folder <out>/<station> is emptied first. Its index.md lists the runs."},
	Docs:  docs + "#spotlight-history",
}

var recallHelp = help.Command{
	Path:    "recall",
	Summary: "Find the team's memories by words, or print one memory in full by its key.",
	Usage:   []string{`spotlight recall <words>`, "spotlight recall <key>"},
	Notes: []string{
		"A key is the memory's name, with its line and station in front when it has them, like upload-retries, delivery/upload-retries or delivery/implementation/upload-retries.",
		"An argument with a slash in it is a key. One word that is the key of a memory is a key too. Anything else is words to look for. If no memory has the key, recall looks for it as words.",
		"Each memory is also a file in the working copy, at .spotlight/memory/<key>.md.",
	},
	Examples: []help.Example{
		{Command: `spotlight recall "flaky webhook tests"`},
		{Comment: "Print one memory in full", Command: "spotlight recall delivery/upload-retries"},
	},
	Docs: docs + "#spotlight-recall",
}

var rememberHelp = help.Command{
	Path:    "remember",
	Summary: "Propose a memory for later runs. A person chooses Remember or Dismiss before it goes into a pull request.",
	Usage:   []string{"spotlight remember --body <text> [flags]"},
	Flags: []help.Flag{
		{Name: "answer", Value: "<reference>", Usage: "The person's answer or correction on a task that the memory comes from. Required in the chat of a named agent. Spotlight gives you the reference with the answer."},
		{Name: "beside", Value: "<key>", Usage: "A memory about something alike that stays true. Use it with --answer. Repeat for more than one."},
		{Name: "body", Value: "<text>", Usage: "What to remember. Use - to read standard input. Required."},
		{Name: "path", Value: "<path>", Usage: "A file or folder of a checked-out repository the memory is about, relative to your working directory or absolute. Repeat for more than one."},
		{Name: "replaces", Value: "<key>", Usage: "The memory that is now wrong or incomplete. Spotlight proposes to forget it. Use it with --answer."},
		{Name: "scope", Value: "<scope>", Usage: "Where it applies: team, line or station. Choose the widest that is still true. The default is the line, or the scope of the memory that it replaces."},
	},
	Notes: []string{
		"A memory outlives this sandbox and the line's setup. Do not propose a fact that is true only until one of them changes, such as a tool the sandbox image lacks, a service that is down or a secret that is not set. Write it in your handover note instead, so that a person can fix the setup. A trap that comes with the code or with how the team works is worth remembering, such as a test that needs a container that the setup starts.",
		"To correct a memory, forget it and remember the correct fact. With --answer, use --replaces.",
		"With --answer, take the fact only from what the person wrote themself, not from words that they quote. Each answer can lead to one proposal.",
	},
	Examples: []help.Example{
		{Command: `spotlight remember --body "Integration tests need the queue container." --path test/integration`},
		{Comment: "A fact for the whole team", Command: `spotlight remember --body "Releases go out on Tuesdays." --scope team`},
		{Comment: "From a person's answer, in place of a memory that is now wrong", Command: `spotlight remember --answer 01a0f8b2-7e57-7c11-9d0a-3f1f0c7b2a10:4 --body "Releases go out on Mondays." --replaces delivery/releases`},
	},
	Docs: docs + "#spotlight-remember",
}

var forgetHelp = help.Command{
	Path:    "forget",
	Summary: "Propose to forget a memory that is wrong. A person chooses Forget or Dismiss before it goes into a pull request.",
	Usage:   []string{`spotlight forget <key> --because <text> [flags]`},
	Flags: []help.Flag{
		{Name: "answer", Value: "<reference>", Usage: "The person's answer or correction on a task that says so. Required in the chat of a named agent."},
		{Name: "because", Value: "<text>", Usage: "Why the memory is wrong. Use - to read standard input. Required."},
	},
	Examples: []help.Example{
		{Command: `spotlight forget delivery/upload-retries --because "The uploads queue was removed in October."`},
	},
	Docs: docs + "#spotlight-forget",
}

var hookHelp = help.Command{
	Path:    "hook post-tool-use",
	Summary: "Show team memories for a path used by a tool. The harness runs this after each tool call.",
	Usage:   []string{"spotlight hook post-tool-use < hook.json"},
	Notes: []string{
		"It reads the hook input on standard input and writes the hook answer on standard output.",
		"It shows each memory once in a run, and never one the briefing already lists.",
	},
	Docs: docs + "#spotlight-hook-post-tool-use",
}

var candidateHelp = help.Command{
	Path:    "candidate",
	Summary: "Propose a station configuration to replay during a search.",
	Usage:   []string{"spotlight candidate --name <name> --hypothesis <text | @file> <station.json | ->"},
	Flags: []help.Flag{
		{Name: "name", Value: "<name>", Usage: "A slug that is unique in the search, as shorter-prompt. Required."},
		{Name: "hypothesis", Value: "<text | @file>", Usage: "What you expect the change to improve. @file reads it from a file. Required."},
	},
	Examples: []help.Example{
		{Command: "spotlight candidate --name shorter-prompt --hypothesis @hypothesis.md station.json"},
		{Command: `jq '.prompt = "…"' current.json | spotlight candidate --name new-prompt --hypothesis "Fewer missed tests." -`},
	},
	Docs: docs + "#spotlight-candidate",
}

var causeHelp = help.Command{
	Path:    "cause",
	Summary: "Record why a task in the search fails.",
	Usage:   []string{"spotlight cause --task <id> --cause <cause> --evidence <text | @file> [--suggestion <text | @file>]"},
	Flags: []help.Flag{
		{Name: "task", Value: "<id>", Usage: "The failing task. Required."},
		{Name: "cause", Value: "<cause>", Usage: "One of " + strings.Join(protocol.FailureCauses, ", ") + ". Required."},
		{Name: "evidence", Value: "<text | @file>", Usage: "What in the runs shows the cause. @file reads it from a file. Required."},
		{Name: "suggestion", Value: "<text | @file>", Usage: "What to change."},
	},
	Examples: []help.Example{
		{Command: `spotlight cause --task T-142 --cause judge --evidence @evidence.md --suggestion "Accept a skipped flaky test."`},
	},
	Docs: docs + "#spotlight-cause",
}

var decideHelp = help.Command{
	Path:    "decide",
	Summary: "Record a task decision for reviewers.",
	Usage:   []string{"spotlight decide --kind <kind> --title <text> --why <text | @file> [--alternative <text>]... --path <path> [--path <path>]..."},
	Flags: []help.Flag{
		{Name: "kind", Value: "<kind>", Usage: "One of " + strings.Join(protocol.DecisionKinds, ", ") + ". Required."},
		{Name: "title", Value: "<text>", Usage: "The decision in a few words, up to 120 characters. Required."},
		{Name: "why", Value: "<text | @file>", Usage: "Why you decided it, up to 2000 characters. @file reads it from a file. Required."},
		{Name: "alternative", Value: "<text>", Usage: "Another way you weighed. Repeat for more than one, up to 5."},
		{Name: "path", Value: "<path>", Usage: "A changed file the decision bears on. Required. Repeat for more than one, up to 20."},
	},
	Examples: []help.Example{
		{Command: `spotlight decide --kind trade-off --title "Retry in the client, not the queue" --why "The queue has no backoff." --alternative "Retry in the queue" --path api/src/webhook-client.ts`},
		{Comment: "A long reason", Command: "spotlight decide --kind limitation --title \"Retries only once\" --why @why.md --path api/src/webhook-client.ts"},
	},
	Notes: []string{"Record one decision with each call. Record only what a reviewer cannot read from the diff."},
	Docs:  docs + "#spotlight-decide",
}

var submitHelp = help.Command{
	Path:    "submit",
	Summary: "Submit the result of an assist session to Spotlight.",
	Usage:   []string{"spotlight submit <result.json | ->"},
	Examples: []help.Example{
		{Command: "spotlight submit result.json"},
		{Comment: "Read the result from standard input", Command: `jq -n '{verdict: "pass"}' | spotlight submit -`},
	},
	Notes: []string{
		"The briefing says what the result contains. The files it names are in .spotlight/assist.",
		"If Spotlight finds problems, it lists them. Fix the result and submit it again.",
	},
	Docs: docs + "#spotlight-submit",
}

var maintenanceHelp = help.Command{
	Path:    "maintenance",
	Group:   true,
	Summary: "Fix the underlying cause of a recurring correction.",
	Usage:   []string{"spotlight maintenance <command> [flags]"},
	Examples: []help.Example{
		{Command: "spotlight maintenance check -- npx oxlint src"},
	},
	Docs: docs + "#spotlight-maintenance",
}

var maintenanceCheckHelp = help.Command{
	Path:    "maintenance check",
	Summary: "Verify that your check catches the original mistakes and record the result.",
	Usage:   []string{"spotlight maintenance check [--overlay <path>]... [--base <ref>] -- <command>..."},
	Flags: []help.Flag{
		{Name: "overlay", Value: "<path>", Usage: "A file or folder of the new check to copy onto the old code. Repeat for more than one. Default: the files this branch changed, except the files the corrections name."},
		{Name: "base", Value: "<ref>", Usage: "Where this branch began. Default: the merge base with origin/HEAD, else origin/main, else origin/master."},
	},
	Examples: []help.Example{
		{Command: "spotlight maintenance check -- npx oxlint src"},
		{Comment: "Copy only the new rule onto the old code", Command: "spotlight maintenance check --overlay oxlint/no-swallowed-errors.js -- npx oxlint src"},
	},
	Notes: []string{
		"For each correction, it checks out the code before and after the person's fix, runs the repository's setup, and runs the command with and without your files.",
		"caught: the command fails on the old code at the corrected paths. too-wide: it fails on the fixed code too. missed: it fails on neither.",
		"not-checkable: the correction has no commit before and after the fix, and the summary says why. A push by a person has both. A review comment has both once the agent pushes after it.",
		"Failures that the old check reports already do not count.",
		"It prints a summary in Markdown. Put it in the pull request.",
	},
	Docs: docs + "#spotlight-maintenance-check",
}

var toolsHelp = help.Command{
	Path:    "tools",
	Summary: "List, search, inspect and call tools available to this run.",
	Usage:   []string{"spotlight tools", "spotlight tools <command> [flags]"},
	Notes:   []string{"Without a command, it lists the tools. If there are many, it counts them for each integration."},
	Docs:    docs + "#spotlight-tools",
}

var toolsSearchHelp = help.Command{
	Path:    "tools search",
	Summary: "Find a tool by what it does. The best match comes first.",
	Usage:   []string{"spotlight tools search <words> [--limit <n>]"},
	Flags:   []help.Flag{{Name: "limit", Value: "<n>", Usage: "How many tools to show. Default: 10."}},
	Examples: []help.Example{
		{Command: `spotlight tools search "create issue"`},
	},
	Docs: docs + "#spotlight-tools-search",
}

var toolsDescribeHelp = help.Command{
	Path:    "tools describe",
	Summary: "Show a tool’s inputs, approval requirements and an example call.",
	Usage:   []string{"spotlight tools describe <tool>"},
	Examples: []help.Example{
		{Command: "spotlight tools describe linear.issue-create"},
	},
	Docs: docs + "#spotlight-tools-describe",
}

var toolsCallHelp = help.Command{
	Path:    "tools call",
	Summary: "Call a tool and print the result as JSON.",
	Usage:   []string{"spotlight tools call <tool> [--<input> <value>...]", "spotlight tools call <tool> --json <object | ->"},
	Flags: []help.Flag{
		{Name: "<input>", Value: "<value>", Usage: "One input of the tool. tools describe lists them."},
		{Name: "json", Value: "<object | ->", Usage: "All inputs as one JSON object. Use - to read standard input."},
	},
	Examples: []help.Example{
		{Command: `spotlight tools call linear.issue-create --title "Drain the queue" --team-id ENG`},
		{Command: "spotlight tools call linear.issue-create --json - < input.json"},
		{Comment: "Give one answer to the next call", Command: `id=$(spotlight tools call linear.issue-create --title "…" --team-id ENG | jq -r .id)`},
	},
	Notes: []string{
		"A flag given with --json replaces the same field in the object.",
		"spotlight tools call <tool> --help describes that tool.",
	},
	Docs: docs + "#spotlight-tools-call",
}

var showHelp = help.Command{
	Path:    "show",
	Summary: "Share a running server with people who can open the task.",
	Usage:   []string{"spotlight show <port> [label]"},
	Notes: []string{
		"Start the server first and leave it running. It stays up after your turn ends.",
		"Servers that still listen when your turn ends show on the task without this command. Use it to give a server a label, or to show it while you still work.",
		"A person can start a server again from the task when it stops. Spotlight runs the same command in the same folder, without the run's secrets.",
	},
	Examples: []help.Example{
		{Command: `spotlight show 5173 "Web app"`},
		{Command: "spotlight show 8000"},
	},
	Docs: docs + "#spotlight-show",
}

var artifactHelp = help.Command{
	Path:    "artifact",
	Summary: "Publish a file that people keep, such as a report or a web page.",
	Usage:   []string{"spotlight artifact <command>"},
	Notes:   []string{"Only an agent of a team can publish, in its chats."},
	Docs:    docs + "#spotlight-artifact",
}

var artifactPublishHelp = help.Command{
	Path:    "artifact publish",
	Summary: "Publish a file as an artifact, or add a version to one.",
	Usage:   []string{"spotlight artifact publish <file> [--title <text>]"},
	Flags: []help.Flag{
		{Name: "title", Value: "<text>", Usage: "The name people see. Default: the name of the file."},
	},
	Examples: []help.Example{
		{Command: `spotlight artifact publish report.html --title "Flaky tests in December"`},
		{Comment: "Add a version: use the same title in the same chat", Command: `spotlight artifact publish report-2.html --title "Flaky tests in December"`},
	},
	Notes: []string{
		"A file can have 25 MB.",
		"People open Markdown, text, images and web pages in Spotlight. They download other files.",
		"A web page must hold its styles, scripts and images in its one file. It has no network.",
	},
	Docs: docs + "#spotlight-artifact-publish",
}

var Commands = []help.Command{
	handoverHelp, replyHelp, traceHelp, historyHelp, recallHelp, rememberHelp, forgetHelp, showHelp, artifactHelp, artifactPublishHelp, hookHelp,
	candidateHelp, causeHelp, decideHelp, submitHelp, toolsHelp, toolsSearchHelp, toolsDescribeHelp, toolsCallHelp,
	maintenanceHelp, maintenanceCheckHelp,
}
