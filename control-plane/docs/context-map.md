# Context map

Generated from `src/context-map.ts` by `npm run arch:write`. `npm run arch` fails when this file is stale.

## Contexts

A context may import another only through its public module: `application/ports/`, `application/contracts/` and `<context>.module.ts`. Infrastructure adapters and specs may also translate its `application/dto/` and `application/errors/`. A context depends only on what is upstream of it, directly or through another upstream context.

| Context | Owns | Upstream |
|---|---|---|
| agents | The named agents of a team: who they are, what they may use and spend, what wakes them, and what they note down. | identity, lines, runs |
| assist | Assist sessions: the helper agent sessions other contexts ask for. | work |
| catalog | The catalog of integrations and tools a team can add. | identity |
| change-review | Change stacks, push diffs, reviews and their checks. | work, assist |
| configuration | Team configuration as code: harness profiles, skills and Terraform state. | work |
| github | GitHub connections, the pull request mirror (mergeability, head checks), webhooks and branch pushes. | identity |
| identity | Workspaces, teams, members, invites, tokens and OIDC trust. | — |
| insights | Run facts and station success, pull request records, alerts and config change outcomes. | change-review, memory, configuration |
| integrations | Integration connections and definitions, hooks, deliveries and tool policies. | configuration |
| lines | Lines, their stations and variants, and the line settings written in Terraform. | identity, catalog |
| maintenance | Corrections and their outside causes, patterns, lessons and follow-through. | replays, memory |
| memory | Team memory: memory sets, proposals and retirements. | work, lines, configuration |
| notifications | Push subscriptions and the notification stream. | work |
| replays | Replays, calibration, station searches, picks, canaries and the search budget. | change-review, insights, configuration, assist |
| runners | Runners, hosts and their outages, pools, sandboxes and egress. | identity, secrets |
| runs | The run lifecycle: start, harness, journal, usage (with whether a cost the harness reports is a price or a guess), archives and how a run ended. | identity, secrets, runners, lines |
| secrets | Secrets and the grants that hand them to runs. | identity |
| work | Tasks, their dispatch to stations, chats, goals, artifacts, inbox requests and notices. | catalog, github, runners, lines, runs, agents |

## Concepts

Each concept has one owner. Others consume its published answer and never re-derive it.

| Concept | Question | Owner | Rule | Published as | Consumers |
|---|---|---|---|---|---|
| named-agent | Who are the agents of a team, what may each use, and is one paused? | agents | `agents/domain/aggregates/agent.aggregate.ts` Agent | port `agents/application/ports/agents.port.ts`<br>port `agents/application/ports/agent-records.port.ts`<br>http `agents/presentation/http/controllers`<br>integration-event `shared-kernel/application/integration-events/agent-created.integration-event.ts`<br>integration-event `shared-kernel/application/integration-events/agent-changed.integration-event.ts`<br>integration-event `shared-kernel/application/integration-events/agent-deleted.integration-event.ts` | work, integrations, configuration |
| agent-wake-up | What woke an agent, may its run begin, and how did it end? | agents | `agents/domain/aggregates/wake-up.aggregate.ts` WakeUp | port `agents/application/ports/wake-ups.port.ts`<br>integration-event `shared-kernel/application/integration-events/wake-up-admitted.integration-event.ts`<br>integration-event `shared-kernel/application/integration-events/wake-up-refused.integration-event.ts`<br>integration-event `shared-kernel/application/integration-events/wake-up-lapsed.integration-event.ts`<br>integration-event `shared-kernel/application/integration-events/wake-up-cancelled.integration-event.ts` | work |
| run-traces | Did the run of a chat leave anything behind, besides its answer to a task? | work | `work/application/services/run-traces.service.ts` RunTraces | inverted-port `agents/application/ports/question-runs.port.ts` | agents |
| agent-routine | What does an agent do by itself, and when is its next turn? | agents | `agents/domain/aggregates/routine.aggregate.ts` Routine | port `agents/application/ports/routines.port.ts`<br>port `agents/application/ports/happenings.port.ts`<br>integration-event `shared-kernel/application/integration-events/routine-paused.integration-event.ts`<br>integration-event `shared-kernel/application/integration-events/routine-idle.integration-event.ts`<br>integration-event `shared-kernel/application/integration-events/routine-cancelled.integration-event.ts` | work, integrations |
| agent-spending | What did an agent spend this month on work that nobody asked for, and is there room for more? | agents | `agents/domain/aggregates/agent-spend.aggregate.ts` AgentSpend | port `agents/application/ports/agent-spending.port.ts`<br>integration-event `shared-kernel/application/integration-events/ceiling-reached.integration-event.ts`<br>integration-event `shared-kernel/application/integration-events/agent-active-again.integration-event.ts`<br>integration-event `shared-kernel/application/integration-events/agent-rest-began.integration-event.ts`<br>integration-event `shared-kernel/application/integration-events/agent-rest-ended.integration-event.ts` | work |
| agent-notebook | What did an agent note down for itself, and who wrote each revision? | agents | `agents/domain/aggregates/notebook.aggregate.ts` Notebook | port `agents/application/ports/notebooks.port.ts` | work |
| goal | What does an agent answer for, and what may it start for that? | work | `work/domain/aggregates/goal.aggregate.ts` Goal | http `work/presentation/http/controllers/goal.controller.ts` | — |
| artifact | What did an agent publish, and who may open it? | work | `work/domain/aggregates/artifact.aggregate.ts` Artifact | http `work/presentation/http/controllers/artifact.controller.ts` | — |
| terraform-names | What does the exported Terraform call a resource? | configuration | `configuration/application/contracts/terraform-names.contract.ts` terraformNameOf | contract `configuration/application/contracts/terraform-names.contract.ts` | memory |
| station-success | Did a run succeed at its station? | insights | `insights/domain/services/run-classification.ts` stationVerdictOf | port `insights/application/ports/run-acceptance.port.ts`<br>port `insights/application/ports/settled-runs.port.ts`<br>port `insights/application/ports/station-run-usage.port.ts`<br>port `insights/application/ports/line-hand-offs.port.ts`<br>read-model `insights/infrastructure/persistence/drizzle/schemas/insights.schema.ts` | replays, maintenance |
| outside-cause | Was a send-back or stop not the agent's fault? | maintenance | `maintenance/domain/services/outside-cause.ts` outsideCauseOf | inverted-port `replays/application/ports/corrected-runs.port.ts`<br>inverted-port `insights/application/ports/send-back-causes.port.ts`<br>inverted-port `insights/application/ports/run-endings.port.ts` | replays, insights |
| working-copy-access | May this person open the working copy of a task or a chat now? | work | `work/application/services/working-copy-targets.service.ts` WorkingCopyTargets | inverted-port `runners/application/ports/working-copy-access.port.ts` | runners |
| conflict-only-send-back | Was a run sent back only because its branch conflicts with its base, by a correction or by the line, which no replay meets? | maintenance | `maintenance/domain/services/conflict-only.ts` conflictOnlyRunsOf | inverted-port `replays/application/ports/corrected-runs.port.ts` | replays |
| base-moved | Did the base branch take work under the run's pushed head? | github | `github/domain/services/pushes-on-base.ts` baseMovedUnder | port `github/application/ports/branch-pushes.port.ts` | maintenance |
| correction | Did a person's or agent's correction fault a run's own work? | maintenance | `maintenance/domain/aggregates/correction.aggregate.ts` Correction | inverted-port `replays/application/ports/corrected-runs.port.ts`<br>inverted-port `insights/application/ports/send-back-causes.port.ts` | replays, insights |
| calibration | Is the station calibrated? | replays | `replays/domain/services/calibration-status.ts` calibrationStatusOf | port `replays/application/ports/station-search-requests.port.ts`<br>http `replays/application/queries/handlers` | maintenance |
| search-plan | How big is the search Spotlight plans, and what does its smallest plan cost? | replays | `replays/domain/services/sized-ceilings.ts` searchBudgetOf | http `replays/application/queries/handlers` | — |
| monthly-budget | How much may a line's searches spend this month? | replays | `replays/domain/services/search-month.ts` monthCeilingsOf | http `replays/application/queries/handlers` | — |
| pattern | What recurring fault does a station show, and where does it stand? | maintenance | `maintenance/domain/aggregates/pattern.aggregate.ts` Pattern | inverted-port `replays/application/ports/pattern-signals.port.ts`<br>inverted-port `replays/application/ports/pattern-aims.port.ts`<br>inverted-port `replays/application/ports/canary-patterns.port.ts`<br>inverted-port `replays/application/ports/station-themes.port.ts`<br>inverted-port `replays/application/ports/search-ask-titles.port.ts` | replays |
| waiting-reason | Why is a pattern waiting, and on whom? | maintenance | `maintenance/domain/services/pattern-waiting-reason.ts` waitingReasonOf | http `maintenance/presentation/http/dto/maintenance.response.dto.ts` | — |
| change-outcome | Did a merged config change make the station better or worse? | insights | `insights/domain/services/change-outcome-verdicts.ts` measureOutcomesOf | port `insights/application/ports/config-change-verdicts.port.ts`<br>read-model `insights/infrastructure/persistence/drizzle/schemas/insights.schema.ts` | maintenance |
| mergeability | Does a pull request conflict with its base? | github | `github/domain/aggregates/pull-request.aggregate.ts` PullRequest | integration-event `shared-kernel/application/integration-events/pull-request-conflicted.integration-event.ts` | integrations, insights |
| pick | Which of a search's candidates goes forward, or why none does? | replays | `replays/domain/services/pending-pick.ts` pendingPickOf | integration-event `shared-kernel/application/integration-events/search-settled.integration-event.ts`<br>port `replays/application/ports/station-search-requests.port.ts` | maintenance |
| canary | Did a candidate config pass its canary on live work? | replays | `replays/domain/services/canary-reading.ts` canaryReadingOf | integration-event `shared-kernel/application/integration-events/config-pull-request-settled.integration-event.ts`<br>inverted-port `lines/application/ports/canary-terms.port.ts` | maintenance, lines |
| run | What did a run do, and how did it end? | runs | `runs/application/contracts/run-failure.contract.ts` runEndingCauseOf | port `runs/application/ports/runs.port.ts`<br>integration-event `shared-kernel/application/integration-events/run-ended.integration-event.ts` | downstream |
| sent-back-run | Which run did a person's send-back send back? | work | `work/domain/services/run-sent-back.ts` runSentBackAt | port `work/application/ports/sent-back-runs.port.ts`<br>integration-event `shared-kernel/application/integration-events/task-acted-on.integration-event.ts` | insights, maintenance |
| run-wait | Why does a queued run wait, and does it only wait its turn for a host or for room? | runs | `runs/domain/value-objects/run-waiting.ts` waitsItsTurn | port `runs/application/ports/run-facts.port.ts`<br>port `runs/application/ports/queued-waits.port.ts`<br>port `runs/application/ports/run-progress.port.ts` | downstream |
| archive-holder-gone | Is the work that held a working copy archive deleted? | work | `work/application/events/handlers/let-go-archives-of-deleted-work.handler.ts` LetGoArchivesOfDeletedWork | inverted-port `runs/application/ports/gone-archive-holders.port.ts` | runs |
| task | Where is a task on its line, and who acts on it next? | work | `work/domain/aggregates/task.aggregate.ts` Task | port `work/application/ports/task-reader.port.ts`<br>integration-event `shared-kernel/application/integration-events/task-passed.integration-event.ts` | downstream |
| model-key | Does the workspace have a model key that egress can inject and that this harness reads? | secrets | `secrets/domain/services/model-key-secrets.ts` ModelKeySecrets | port `secrets/application/ports/model-keys.port.ts` | work |
| line | What are a line's stations and settings? | lines | `lines/domain/aggregates/line.aggregate.ts` Line | port `lines/application/ports/lines.port.ts`<br>integration-event `shared-kernel/application/integration-events/line-changed.integration-event.ts` | downstream |
| pull-request | What is a pull request's state on GitHub? | github | `github/domain/aggregates/pull-request.aggregate.ts` PullRequest | port `github/application/ports/pull-request.port.ts`<br>integration-event `shared-kernel/application/integration-events/pull-request-closed.integration-event.ts`<br>integration-event `shared-kernel/application/integration-events/pull-request-reopened.integration-event.ts` | downstream |

## Known re-derivations

Code that answers an owned concept again, until it is fixed.

| Concept | Where | How | Tracked |
|---|---|---|---|
| base-moved | `insights/domain/services/followed-run.ts` | Station success ties a base-moved conflict to a run by a timing window: after the run ends, before its work comes back. The owner's answer is for the head the conflict was read at, and Insights keeps no run's pushed heads. | R11-P3-34 (#1370, partly: it keeps the window) |
| run | `insights/domain/value-objects/run-end.vo.ts` | RunEnd.ran asks for the time-out by name instead of asking Runs whether only a cancellation ended the run. | fix queue |
| run | `insights/domain/value-objects/run-ending.ts` | TIMED_OUT_ENDINGS lists the endings with which a run that timed out counts as timed out, for RunFact.timedOut and the SQL readers, which Runs does not publish. | fix queue |
| run | `insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql.ts` | timedOut tells from the stored ending and failure which runs timed out, by the endings run-ending.ts lists, as RunFact.timedOut does for one run, since a query cannot call it. | fix queue |
| run | `work/domain/services/trialability.ts` | BEFORE_ITS_WORK lists the failures of a run whose agent did no work, which Runs does not publish. runSentBackAt does not ask it, so a run that was never provisioned still counts as sent back. | fix queue |
| sent-back-run | `insights/domain/aggregates/run-record.aggregate.ts` | RunRecord.creditedWithActionAt: an action that names no run counts for the last run Insights heard the end of there. Work names the run of each message since #1496, so this is left for the actions that are no message, and for events from before it. | fix queue |

## Dependencies between contexts

Imports between contexts in `src/contexts`, specs left out (`depcruise --collapse`).

```mermaid
flowchart LR

subgraph 0["src"]
subgraph 1["contexts"]
2["agents"]
3["assist"]
4["catalog"]
5["change-review"]
6["configuration"]
7["github"]
8["identity"]
9["insights"]
A["integrations"]
B["lines"]
C["maintenance"]
D["memory"]
E["notifications"]
F["replays"]
G["runners"]
H["runs"]
I["secrets"]
J["work"]
end
end
2-->H
2-->8
2-->B
2-->G
3-->H
3-->J
4-->8
5-->H
5-->7
5-->J
5-->8
5-->G
5-->3
6-->8
6-->B
6-->2
6-->G
6-->I
6-->H
6-->J
7-->8
9-->H
9-->J
9-->6
9-->7
9-->B
9-->D
9-->8
A-->J
A-->8
A-->I
A-->2
A-->B
A-->7
A-->6
A-->H
B-->4
B-->8
C-->F
C-->9
C-->B
C-->7
C-->J
C-->5
C-->8
C-->D
C-->3
D-->6
D-->7
D-->8
D-->B
D-->J
E-->8
E-->J
F-->5
F-->6
F-->7
F-->8
F-->9
F-->B
F-->G
F-->H
F-->I
F-->J
F-->3
G-->8
G-->I
H-->8
H-->B
H-->G
H-->I
I-->8
J-->2
J-->4
J-->7
J-->8
J-->B
J-->G
J-->H
J-->I
```
