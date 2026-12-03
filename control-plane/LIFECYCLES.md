# Lifecycles

Generated from every `src/contexts/*/domain/lifecycles/*.lifecycle.ts`. Do not edit by hand. To write it again: `SPOTLIGHT_WRITE_LIFECYCLES=1 npx vitest run --project unit test/architecture/lifecycles.spec.ts`

## assist: assist session

`ASSIST_SESSION_LIFECYCLE` in `src/contexts/assist/domain/lifecycles/assist-session.lifecycle.ts`. Terminal: `submitted`, `failed`.

```mermaid
stateDiagram-v2
  [*] --> ordered
  ordered --> running: queue
  running --> submitted: submit
  ordered --> failed: fail
  running --> failed: fail
  submitted --> [*]
  failed --> [*]
```

## change-review: change stack redraft

`CHANGE_STACK_REDRAFT_LIFECYCLE` in `src/contexts/change-review/domain/lifecycles/change-stack-redraft.lifecycle.ts`. Terminal: none.

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> redrafting: request
  redrafting --> idle: finish
  redrafting --> idle: stop
```

## change-review: change stack

`CHANGE_STACK_LIFECYCLE` in `src/contexts/change-review/domain/lifecycles/change-stack.lifecycle.ts`. Terminal: `ready`.

```mermaid
stateDiagram-v2
  [*] --> generating
  generating --> ready: propose
  generating --> failed: fail
  generating --> ready: redraft
  ready --> ready: redraft
  failed --> ready: redraft
  ready --> [*]
```

## change-review: decision set

`DECISION_SET_LIFECYCLE` in `src/contexts/change-review/domain/lifecycles/decision-set.lifecycle.ts`. Terminal: `merged`.

```mermaid
stateDiagram-v2
  [*] --> proposed
  proposed --> proposed: record
  proposed --> merged: merge
  merged --> merged: merge
  merged --> [*]
```

## change-review: push diff

`PUSH_DIFF_LIFECYCLE` in `src/contexts/change-review/domain/lifecycles/push-diff.lifecycle.ts`. Terminal: `diffed`, `failed`, `superseded`.

```mermaid
stateDiagram-v2
  [*] --> waiting
  waiting --> diffed: diff
  waiting --> superseded: supersede
  waiting --> failed: fail
  waiting --> failed: expire
  diffed --> [*]
  failed --> [*]
  superseded --> [*]
```

## change-review: question answer

`QUESTION_ANSWER_LIFECYCLE` in `src/contexts/change-review/domain/lifecycles/question-answer.lifecycle.ts`. Terminal: none.

```mermaid
stateDiagram-v2
  [*] --> pending
  [*] --> graded
  pending --> pending: answer
  graded --> pending: answer
  failed --> pending: answer
  pending --> graded: miss
  graded --> graded: miss
  failed --> graded: miss
  pending --> graded: grade
  pending --> failed: fail
```

## change-review: review comment

`REVIEW_COMMENT_LIFECYCLE` in `src/contexts/change-review/domain/lifecycles/review-comment.lifecycle.ts`. Terminal: `deleted`.

```mermaid
stateDiagram-v2
  [*] --> draft
  [*] --> sending
  [*] --> posted
  draft --> sending: submit
  sending --> posted: post
  sending --> failed: fail
  sending --> draft: returnToDraft
  draft --> deleted: delete
  sending --> deleted: delete
  posted --> deleted: delete
  failed --> deleted: delete
  deleted --> [*]
```

## change-review: review

`REVIEW_LIFECYCLE` in `src/contexts/change-review/domain/lifecycles/review.lifecycle.ts`. Terminal: `posted`, `failed`, `discarded`.

```mermaid
stateDiagram-v2
  [*] --> submitted
  submitted --> posted: post
  submitted --> failed: fail
  submitted --> discarded: discard
  posted --> [*]
  failed --> [*]
  discarded --> [*]
```

## change-review: change stack check

`STACK_CHECK_LIFECYCLE` in `src/contexts/change-review/domain/lifecycles/stack-check.lifecycle.ts`. Terminal: `checked`, `skipped`.

```mermaid
stateDiagram-v2
  [*] --> waiting
  waiting --> checked: check
  waiting --> skipped: skip
  waiting --> skipped: expire
  waiting --> redrafting: failLayers
  redrafting --> waiting: takeRedraft
  redrafting --> checked: retainLayers
  checked --> [*]
  skipped --> [*]
```

## github: pull request

`PULL_REQUEST_LIFECYCLE` in `src/contexts/github/domain/lifecycles/pull-request.lifecycle.ts`. Terminal: `merged`.

```mermaid
stateDiagram-v2
  [*] --> open
  [*] --> merged
  [*] --> closed
  open --> closed: close
  open --> merged: merge
  closed --> merged: merge
  closed --> open: reopen
  merged --> [*]
```

## identity: user email

`USER_EMAIL_LIFECYCLE` in `src/contexts/identity/domain/lifecycles/user-email.lifecycle.ts`. Terminal: `verified`.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> expired: expire
  pending --> pending: resend
  expired --> pending: resend
  pending --> verified: verify
  verified --> verified: verify
  verified --> [*]
```

## identity: workspace invite

`WORKSPACE_INVITE_LIFECYCLE` in `src/contexts/identity/domain/lifecycles/workspace-invite.lifecycle.ts`. Terminal: `accepted`, `revoked`.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> expired: expire
  pending --> pending: resend
  expired --> pending: resend
  pending --> accepted: accept
  pending --> revoked: revoke
  expired --> revoked: revoke
  revoked --> revoked: revoke
  accepted --> [*]
  revoked --> [*]
```

## insights: config change outcome

`CONFIG_CHANGE_OUTCOME_LIFECYCLE` in `src/contexts/insights/domain/lifecycles/config-change-outcome.lifecycle.ts`. Terminal: `closed`, `superseded`.

```mermaid
stateDiagram-v2
  [*] --> collecting
  collecting --> closed: close
  collecting --> superseded: supersede
  closed --> [*]
  superseded --> [*]
```

## integrations: hook firing

`HOOK_FIRING_LIFECYCLE` in `src/contexts/integrations/domain/lifecycles/hook-firing.lifecycle.ts`. Terminal: `done`, `failed`, `superseded`, `skipped`.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> working: claim
  working --> working: claim
  working --> working: takeStep
  working --> pending: wait
  working --> working: match
  working --> working: stopForLoop
  working --> pending: retry
  working --> done: complete
  working --> failed: fail
  working --> superseded: supersede
  working --> skipped: skip
  done --> [*]
  failed --> [*]
  superseded --> [*]
  skipped --> [*]
```

## integrations: inbound delivery

`INBOUND_DELIVERY_LIFECYCLE` in `src/contexts/integrations/domain/lifecycles/inbound-delivery.lifecycle.ts`. Terminal: `done`.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> working: claim
  working --> working: claim
  working --> done: complete
  working --> pending: retry
  working --> failed: fail
  failed --> pending: redeliver
  done --> [*]
```

## maintenance: pattern

`PATTERN_LIFECYCLE` in `src/contexts/maintenance/domain/lifecycles/pattern.lifecycle.ts`. Terminal: none.

```mermaid
stateDiagram-v2
  [*] --> watching
  watching --> surfaced: surface
  surfaced --> watching: hold
  surfaced --> dismissed: dismiss
  watching --> dismissed: keep
  surfaced --> dismissed: keep
  fixing --> dismissed: keep
  dismissed --> surfaced: comeBack
  surfaced --> filed: fileToTask
  surfaced --> fixing: fileToFix
  filed --> fixing: merge
  filed --> dismissed: abandon
  fixing --> fixing: settle
  fixing --> surfaced: endSearch
  fixing --> surfaced: findUnapplied
  fixing --> resolved: resolve
  fixing --> surfaced: reopen
  resolved --> surfaced: reopen
  filed --> surfaced: revert
  fixing --> surfaced: revert
  resolved --> surfaced: revert
```

## memory: duplicate check

`DUPLICATE_CHECK_LIFECYCLE` in `src/contexts/memory/domain/lifecycles/duplicate-check.lifecycle.ts`. Terminal: `compared`, `failed`.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> pending: ask
  pending --> compared: compare
  pending --> failed: fail
  compared --> [*]
  failed --> [*]
```

## memory: memory proposal

`MEMORY_PROPOSAL_LIFECYCLE` in `src/contexts/memory/domain/lifecycles/memory-proposal.lifecycle.ts`. Terminal: `lapsed`.

```mermaid
stateDiagram-v2
  [*] --> proposed
  proposed --> approved: approve
  proposed --> rejected: reject
  approved --> lapsed: lapse
  rejected --> proposed: restore
  lapsed --> [*]
```

## memory: memory

`MEMORY_LIFECYCLE` in `src/contexts/memory/domain/lifecycles/memory.lifecycle.ts`. Terminal: `superseded`.

```mermaid
stateDiagram-v2
  [*] --> active
  active --> active: correct
  active --> retired: retire
  active --> superseded: supersede
  retired --> active: restore
  superseded --> [*]
```

## memory: memory upkeep proposal

`UPKEEP_PROPOSAL_LIFECYCLE` in `src/contexts/memory/domain/lifecycles/upkeep-proposal.lifecycle.ts`. Terminal: `applied`, `rejected`, `lapsed`.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> approved: approve
  pending --> rejected: reject
  approved --> applied: apply
  approved --> lapsed: lapse
  applied --> [*]
  rejected --> [*]
  lapsed --> [*]
```

## replays: change judging

`CHANGE_JUDGING_LIFECYCLE` in `src/contexts/replays/domain/lifecycles/change-judging.lifecycle.ts`. Terminal: `failed`.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> judged: judge
  pending --> failed: fail
  judged --> pending: requeue
  failed --> [*]
```

## replays: config pull request

`CONFIG_PULL_REQUEST_LIFECYCLE` in `src/contexts/replays/domain/lifecycles/config-pull-request.lifecycle.ts`. Terminal: `merged`, `failed`.

```mermaid
stateDiagram-v2
  [*] --> opening
  [*] --> failed
  opening --> opened: open
  opening --> failed: fail
  opened --> closing: closeAsStale
  closing --> closed: close
  closing --> closed: giveUpClosing
  opened --> closed: closeOnHost
  closing --> closed: closeOnHost
  opened --> merged: mergeOnHost
  closing --> merged: mergeOnHost
  closed --> merged: mergeOnHost
  closed --> opened: reopen
  merged --> [*]
  failed --> [*]
```

## replays: replay

`REPLAY_LIFECYCLE` in `src/contexts/replays/domain/lifecycles/replay.lifecycle.ts`. Terminal: `finished`, `stopped`, `ceiling-reached`.

```mermaid
stateDiagram-v2
  state "ceiling-reached" as ceiling_reached
  [*] --> queued
  queued --> running: reserve
  running --> running: reserve
  queued --> finished: finish
  running --> finished: finish
  queued --> ceiling_reached: reachCeiling
  running --> ceiling_reached: reachCeiling
  queued --> stopped: stop
  running --> stopped: stop
  finished --> [*]
  stopped --> [*]
  ceiling_reached --> [*]
```

## replays: search iteration

`SEARCH_ITERATION_LIFECYCLE` in `src/contexts/replays/domain/lifecycles/search-iteration.lifecycle.ts`. Terminal: `ended`, `failed`.

```mermaid
stateDiagram-v2
  [*] --> wanted
  wanted --> running: queue
  wanted --> ended: end
  running --> ended: end
  wanted --> failed: fail
  running --> failed: fail
  wanted --> ended: take
  wanted --> ended: findNoFailures
  ended --> [*]
  failed --> [*]
```

## replays: search

`SEARCH_LIFECYCLE` in `src/contexts/replays/domain/lifecycles/search.lifecycle.ts`. Terminal: `finished`, `stopped`.

```mermaid
stateDiagram-v2
  state "holding-out" as holding_out
  [*] --> seeding
  seeding --> searching: search
  searching --> holding_out: holdOut
  searching --> finished: finish
  holding_out --> finished: finish
  seeding --> stopped: stop
  searching --> stopped: stop
  holding_out --> stopped: stop
  finished --> [*]
  stopped --> [*]
```

## replays: side-by-side judging

`SIDE_BY_SIDE_JUDGING_LIFECYCLE` in `src/contexts/replays/domain/lifecycles/side-by-side-judging.lifecycle.ts`. Terminal: `judged`, `failed`.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> judged: judge
  pending --> failed: fail
  judged --> [*]
  failed --> [*]
```

## runners: runner

`RUNNER_LIFECYCLE` in `src/contexts/runners/domain/lifecycles/runner.lifecycle.ts`. Terminal: `ended`.

```mermaid
stateDiagram-v2
  [*] --> waiting
  waiting --> working: claim
  waiting --> ended: end
  working --> ended: end
  ended --> ended: end
  ended --> [*]
```

## runners: sandbox

`SANDBOX_LIFECYCLE` in `src/contexts/runners/domain/lifecycles/sandbox.lifecycle.ts`. Terminal: `gone`.

```mermaid
stateDiagram-v2
  [*] --> open
  open --> open: place
  open --> open: hold
  open --> open: retire
  open --> draining: drain
  open --> gone: lose
  draining --> gone: lose
  gone --> [*]
```

## runs: network call

`NETWORK_CALL_LIFECYCLE` in `src/contexts/runs/domain/lifecycles/network-call.lifecycle.ts`. Terminal: `answered`, `expired`, `cancelled`.

```mermaid
stateDiagram-v2
  [*] --> waiting
  waiting --> claimed: claim
  claimed --> answered: answer
  waiting --> expired: expire
  claimed --> expired: expire
  waiting --> cancelled: cancel
  claimed --> cancelled: cancel
  answered --> [*]
  expired --> [*]
  cancelled --> [*]
```

## runs: run

`RUN_LIFECYCLE` in `src/contexts/runs/domain/lifecycles/run.lifecycle.ts`. Terminal: `completed`, `failed`, `cancelled`.

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> claimed: claim
  claimed --> queued: requeue
  claimed --> suspended: suspend
  suspended --> queued: resume
  queued --> completed: complete
  claimed --> completed: complete
  suspended --> completed: complete
  queued --> failed: fail
  claimed --> failed: fail
  suspended --> failed: fail
  queued --> cancelled: cancel
  claimed --> cancelled: cancel
  suspended --> cancelled: cancel
  completed --> [*]
  failed --> [*]
  cancelled --> [*]
```

## runs: working copy archive

`WORKING_COPY_ARCHIVE_LIFECYCLE` in `src/contexts/runs/domain/lifecycles/working-copy-archive.lifecycle.ts`. Terminal: `removed`.

```mermaid
stateDiagram-v2
  [*] --> granted
  granted --> completed: complete
  completed --> completed: complete
  removed --> removed: completeAfterRemoval
  granted --> removed: remove
  completed --> removed: remove
  removed --> removed: remove
  removed --> [*]
```

## secrets: run grants

`RUN_GRANTS_LIFECYCLE` in `src/contexts/secrets/domain/lifecycles/run-grants.lifecycle.ts`. Terminal: `ended`.

```mermaid
stateDiagram-v2
  state "lease-lost" as lease_lost
  [*] --> active
  active --> active: holdLease
  lease_lost --> active: holdLease
  active --> lease_lost: loseLease
  lease_lost --> lease_lost: loseLease
  active --> ended: end
  lease_lost --> ended: end
  ended --> ended: end
  ended --> [*]
```

## work: dispatch

`DISPATCH_LIFECYCLE` in `src/contexts/work/domain/lifecycles/dispatch.lifecycle.ts`. Terminal: `enqueued`, `refused`.

```mermaid
stateDiagram-v2
  [*] --> ordered
  [*] --> refused
  ordered --> enqueued: enqueue
  enqueued --> enqueued: enqueue
  ordered --> refused: refuse
  refused --> refused: refuse
  enqueued --> [*]
  refused --> [*]
```

## work: hold

`HOLD_LIFECYCLE` in `src/contexts/work/domain/lifecycles/hold.lifecycle.ts`. Terminal: `ended`.

```mermaid
stateDiagram-v2
  [*] --> open
  open --> open: takeTurn
  open --> open: holdMove
  open --> ended: end
  ended --> [*]
```

## work: inbox request

`INBOX_REQUEST_LIFECYCLE` in `src/contexts/work/domain/lifecycles/inbox-request.lifecycle.ts`. Terminal: none.

```mermaid
stateDiagram-v2
  [*] --> open
  open --> resolved: resolve
  resolved --> open: reopen
```

## work: notice

`NOTICE_LIFECYCLE` in `src/contexts/work/domain/lifecycles/notice.lifecycle.ts`. Terminal: none.

```mermaid
stateDiagram-v2
  [*] --> open
  open --> resolved: resolve
  resolved --> open: reopen
```

## work: task proposal

`TASK_PROPOSAL_LIFECYCLE` in `src/contexts/work/domain/lifecycles/task-proposal.lifecycle.ts`. Terminal: `created`.

```mermaid
stateDiagram-v2
  [*] --> open
  open --> accepted: accept
  accepted --> created: create
  accepted --> open: reopen
  open --> dismissed: dismiss
  open --> replaced: replace
  dismissed --> open: restore
  replaced --> open: restore
  created --> [*]
```
