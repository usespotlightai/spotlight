---
name: spotlight-propose
description: Propose new tasks for a person to create, each at a station of one of the team's lines. Use when you find work outside the scope of this task, or when the plan you made splits into parts that are each done and reviewed on their own.
---

## Proposing a task

Run this, from anywhere in the workspace:

```
spotlight tools call propose-task --line <line> --station <station> --title "<what it is>" < description.md
```

Name the line and the station by their keys. The briefing lists the team's
lines and their stations.

Nothing is created when you propose. A person sees each proposal on this task
and in their inbox, and decides whether to create it. Do not propose what this
task should do itself: do that work here.

Put in the description everything whoever works it needs to know. They do not
see this task. Give the new task each file of this task it needs with
`--attach <path>`, once for each file.

## Order

Spotlight answers with the number of the proposal, as `{"number": 2}`.
Proposals are numbered from 1 in the order you make them. Propose the steps
of a plan in the order they are built, and refer to each by its proposal
number, in descriptions too. Do not number the titles yourself, as in 1/5:
the person sees each proposal with its number.

When a task can only start after an earlier proposal of this task is done,
name it with `--blocked-by <number>`, once for each or as one list, as in
`--blocked-by 1,2`. When it waits for a task that already
exists, name it with `--blocked-by <task id>`. It can be any open task of the
team. `spotlight tools call open-tasks` lists the open tasks of this line,
when your station has that tool. To make it wait for this task, name this
task's id. The new task then waits in Backlog and starts by itself when each
is completed.

Proposals that do not wait for each other can run at the same time, also when
they wait for the same earlier task. None of them sees what the others do.
Where two of them make the same kind of choice, such as an error message, a
flag, a name or the shape of a response, decide it once. Write it in the same
words in the description of each, so that their changes agree when they are
merged.

When a new proposal takes the place of earlier ones, name each with
`--replaces <number>`.

## Then

Do not wait for the person to decide. Carry on with this task and hand over
as usual.
