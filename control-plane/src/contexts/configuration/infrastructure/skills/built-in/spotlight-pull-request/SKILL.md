---
name: spotlight-pull-request
description: Open a pull request for the branch this task was worked on, or change its title and description, through Spotlight. Use when the work at this station is ready for someone to review and merge, or when the description no longer says what the branch does.
---

## Opening a pull request

Run this, from anywhere in the workspace:

```
spotlight tools call pull-request --title "<a title in the repository's form>" --body "<the detail>"
```

Spotlight opens it for the branch this task was worked on, and answers with
its address, as `{"url": "…"}`. You cannot reach the host yourself, and do
not need to: what it takes to open one never leaves Spotlight.

Title it the way the repository titles its pull requests, not with the
task's title. Where the repository writes down how, in CONTRIBUTING.md,
AGENTS.md or CLAUDE.md, follow that. Otherwise, read the subjects of the last
commits on the base branch, leaving out merge commits, and use the same form:

```
git log --no-merges --format=%s -15 refs/spotlight/base-branch
```

A long body is easier piped in, as `spotlight tools call pull-request --title "…" < body.md`.

Where the line works in several repositories, name the one the change is in
with `--repository <name>`. A task has one pull request in each repository.
When you change files in two repositories, call it once for each, and name
each repository.

Calling it again for a repository where one is already open, or merged,
changes the title and body of that one, and answers with its address. Where
the task's pull request was closed without merging, calling it opens a new one
from the branch, and that is the task's pull request from then on. A task does
not finish at the end of its line while all its pull requests in a repository
were closed without merging, so open a new one there before you hand it over
as done.

A task is done when its pull request merges. Where it was agreed to split
the task, and this pull request does only part of it, name the rest with
`--rest "<the rest, in a line>"`, as in `--rest "Add the time zone flag to the CLI"`.
Spotlight proposes the rest as a task blocked by this one, for a person to
create. Without it, nothing is left to do the rest once this one merges.

Without `--repository`, it changes the task's first pull request. Without
`--body`, the body stays as it is. Call it again when the branch changes what
the description says, so that the description stays true.
