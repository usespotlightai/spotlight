// The context map: which bounded context owns each concept, how it publishes it, and who may consume it.
// It is the single source for the architecture checks (`npm run arch`), the dependency-cruiser config and docs/context-map.md.
// Paths are relative to src/. A new concept, or a change to an owned one, updates this file in the same pull request.

export const CONTEXT_NAMES = [
  'agents',
  'assist',
  'catalog',
  'change-review',
  'configuration',
  'github',
  'identity',
  'insights',
  'integrations',
  'lines',
  'maintenance',
  'memory',
  'notifications',
  'replays',
  'runners',
  'runs',
  'secrets',
  'work',
] as const;

export type ContextName = (typeof CONTEXT_NAMES)[number];

export interface BoundedContext {
  readonly owns: string;
  // The contexts it may depend on directly; whatever those reach, it may reach too.
  readonly upstream: readonly ContextName[];
}

// What another context may import of a context: its ports, its contracts and its Nest module.
// Infrastructure adapters and specs may also translate its dto and errors. Everything else stays private.
export const PUBLIC_MODULE = {
  everywhere: ['application/ports/', 'application/contracts/'],
  module: '{context}.module.ts',
  adaptersOnly: ['application/dto/', 'application/errors/'],
} as const;

type Published =
  | {
      // A port the owner defines and implements; consumers import its token and interface.
      readonly kind: 'port';
      readonly at: string;
    }
  | {
      // Types, values and pure functions that the owner publishes; consumers import them as they are.
      readonly kind: 'contract';
      readonly at: string;
    }
  | {
      // A port a consumer defines and the owner implements in an infrastructure adapter.
      readonly kind: 'inverted-port';
      readonly at: string;
    }
  | {
      readonly kind: 'integration-event';
      readonly at: string;
    }
  | {
      // A stored answer or API the owner keeps; no other context imports it.
      readonly kind: 'read-model' | 'http';
      readonly at: string;
    };

interface Rederivation {
  readonly at: string;
  // The declaration that re-derives the concept. With a name, `npm run arch` finds it and keeps it listed until it is gone.
  readonly name?: string;
  readonly how: string;
  // A finding ID, an open pull request, or 'fix queue' when nothing fixes it yet.
  readonly tracked: string;
}

export interface Concept {
  readonly question: string;
  readonly owner: ContextName;
  readonly rule: { readonly at: string; readonly symbol: string };
  readonly publishedAs: readonly Published[];
  // 'downstream' is every context the map lets reach the owner.
  readonly consumers: readonly ContextName[] | 'downstream';
  // Names that declare this concept. Only the owner may declare them.
  readonly names: readonly string[];
  readonly rederivedIn: readonly Rederivation[];
}

const INSIGHTS_PORTS = 'contexts/insights/application/ports';
const REPLAYS_PORTS = 'contexts/replays/application/ports';
const EVENTS = 'shared-kernel/application/integration-events';

export const CONTEXTS: Readonly<Record<ContextName, BoundedContext>> = {
  identity: {
    owns: 'Workspaces, teams, members, invites, tokens and OIDC trust.',
    upstream: [],
  },
  secrets: {
    owns: 'Secrets and the grants that hand them to runs.',
    upstream: ['identity'],
  },
  catalog: {
    owns: 'The catalog of integrations and tools a team can add.',
    upstream: ['identity'],
  },
  github: {
    owns: 'GitHub connections, the pull request mirror (mergeability, head checks), webhooks and branch pushes.',
    upstream: ['identity'],
  },
  runners: {
    owns: 'Runners, hosts and their outages, pools, sandboxes and egress.',
    upstream: ['identity', 'secrets'],
  },
  lines: {
    owns: 'Lines, their stations and variants, and the line settings written in Terraform.',
    upstream: ['identity', 'catalog'],
  },
  runs: {
    owns: 'The run lifecycle: start, harness, journal, usage (with whether a cost the harness reports is a price or a guess), archives and how a run ended.',
    upstream: ['identity', 'secrets', 'runners', 'lines'],
  },
  agents: {
    owns: 'The named agents of a team: who they are, what they may use and spend, what wakes them, and what they note down.',
    upstream: ['identity', 'lines', 'runs'],
  },
  work: {
    owns: 'Tasks, their dispatch to stations, chats, goals, artifacts, inbox requests and notices.',
    upstream: ['catalog', 'github', 'runners', 'lines', 'runs', 'agents'],
  },
  configuration: {
    owns: 'Team configuration as code: harness profiles, skills and Terraform state.',
    upstream: ['work'],
  },
  'change-review': {
    owns: 'Change stacks, push diffs, reviews and their checks.',
    upstream: ['work', 'assist'],
  },
  memory: {
    owns: 'Team memory: memory sets, proposals and retirements.',
    upstream: ['work', 'lines', 'configuration'],
  },
  insights: {
    owns: 'Run facts and station success, pull request records, alerts and config change outcomes.',
    upstream: ['change-review', 'memory', 'configuration'],
  },
  replays: {
    owns: 'Replays, calibration, station searches, picks, canaries and the search budget.',
    upstream: ['change-review', 'insights', 'configuration', 'assist'],
  },
  integrations: {
    owns: 'Integration connections and definitions, hooks, deliveries and tool policies.',
    upstream: ['configuration'],
  },
  notifications: {
    owns: 'Push subscriptions and the notification stream.',
    upstream: ['work'],
  },
  assist: {
    owns: 'Assist sessions: the helper agent sessions other contexts ask for.',
    upstream: ['work'],
  },
  maintenance: {
    owns: 'Corrections and their outside causes, patterns, lessons and follow-through.',
    upstream: ['replays', 'memory'],
  },
};

export const CONCEPTS: Readonly<Record<string, Concept>> = {
  'named-agent': {
    question:
      'Who are the agents of a team, what may each use, and is one paused?',
    owner: 'agents',
    rule: {
      at: 'contexts/agents/domain/aggregates/agent.aggregate.ts',
      symbol: 'Agent',
    },
    publishedAs: [
      { kind: 'port', at: 'contexts/agents/application/ports/agents.port.ts' },
      {
        kind: 'port',
        at: 'contexts/agents/application/ports/agent-records.port.ts',
      },
      {
        kind: 'http',
        at: 'contexts/agents/presentation/http/controllers',
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/agent-created.integration-event.ts`,
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/agent-changed.integration-event.ts`,
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/agent-deleted.integration-event.ts`,
      },
    ],
    consumers: ['work', 'integrations', 'configuration'],
    names: ['Agent', 'AgentRights', 'AgentName'],
    rederivedIn: [],
  },
  'agent-wake-up': {
    question: 'What woke an agent, may its run begin, and how did it end?',
    owner: 'agents',
    rule: {
      at: 'contexts/agents/domain/aggregates/wake-up.aggregate.ts',
      symbol: 'WakeUp',
    },
    publishedAs: [
      {
        kind: 'port',
        at: 'contexts/agents/application/ports/wake-ups.port.ts',
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/wake-up-admitted.integration-event.ts`,
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/wake-up-refused.integration-event.ts`,
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/wake-up-lapsed.integration-event.ts`,
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/wake-up-cancelled.integration-event.ts`,
      },
    ],
    consumers: ['work'],
    names: ['WakeUp', 'WakeUpCause', 'WakeUpPlace'],
    rederivedIn: [],
  },
  'run-traces': {
    question:
      'Did the run of a chat leave anything behind, besides its answer to a task?',
    owner: 'work',
    rule: {
      at: 'contexts/work/application/services/run-traces.service.ts',
      symbol: 'RunTraces',
    },
    publishedAs: [
      {
        kind: 'inverted-port',
        at: 'contexts/agents/application/ports/question-runs.port.ts',
      },
    ],
    consumers: ['agents'],
    names: ['RunTraces'],
    rederivedIn: [],
  },
  'agent-routine': {
    question: 'What does an agent do by itself, and when is its next turn?',
    owner: 'agents',
    rule: {
      at: 'contexts/agents/domain/aggregates/routine.aggregate.ts',
      symbol: 'Routine',
    },
    publishedAs: [
      {
        kind: 'port',
        at: 'contexts/agents/application/ports/routines.port.ts',
      },
      {
        kind: 'port',
        at: 'contexts/agents/application/ports/happenings.port.ts',
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/routine-paused.integration-event.ts`,
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/routine-idle.integration-event.ts`,
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/routine-cancelled.integration-event.ts`,
      },
    ],
    consumers: ['work', 'integrations'],
    names: ['Routine', 'RoutineSchedule', 'RoutineTask'],
    rederivedIn: [],
  },
  'agent-spending': {
    question:
      'What did an agent spend this month on work that nobody asked for, and is there room for more?',
    owner: 'agents',
    rule: {
      at: 'contexts/agents/domain/aggregates/agent-spend.aggregate.ts',
      symbol: 'AgentSpend',
    },
    publishedAs: [
      {
        kind: 'port',
        at: 'contexts/agents/application/ports/agent-spending.port.ts',
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/ceiling-reached.integration-event.ts`,
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/agent-active-again.integration-event.ts`,
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/agent-rest-began.integration-event.ts`,
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/agent-rest-ended.integration-event.ts`,
      },
    ],
    consumers: ['work'],
    names: ['AgentSpend', 'MonthlyCeiling'],
    rederivedIn: [],
  },
  'agent-notebook': {
    question:
      'What did an agent note down for itself, and who wrote each revision?',
    owner: 'agents',
    rule: {
      at: 'contexts/agents/domain/aggregates/notebook.aggregate.ts',
      symbol: 'Notebook',
    },
    publishedAs: [
      {
        kind: 'port',
        at: 'contexts/agents/application/ports/notebooks.port.ts',
      },
    ],
    consumers: ['work'],
    names: ['Notebook', 'NotebookRevision'],
    rederivedIn: [],
  },
  goal: {
    question: 'What does an agent answer for, and what may it start for that?',
    owner: 'work',
    rule: {
      at: 'contexts/work/domain/aggregates/goal.aggregate.ts',
      symbol: 'Goal',
    },
    publishedAs: [
      {
        kind: 'http',
        at: 'contexts/work/presentation/http/controllers/goal.controller.ts',
      },
    ],
    consumers: [],
    names: ['Goal', 'GoalTerms'],
    rederivedIn: [],
  },
  artifact: {
    question: 'What did an agent publish, and who may open it?',
    owner: 'work',
    rule: {
      at: 'contexts/work/domain/aggregates/artifact.aggregate.ts',
      symbol: 'Artifact',
    },
    publishedAs: [
      {
        kind: 'http',
        at: 'contexts/work/presentation/http/controllers/artifact.controller.ts',
      },
    ],
    consumers: [],
    names: ['Artifact', 'ArtifactAudience'],
    rederivedIn: [],
  },
  'terraform-names': {
    question: 'What does the exported Terraform call a resource?',
    owner: 'configuration',
    rule: {
      at: 'contexts/configuration/application/contracts/terraform-names.contract.ts',
      symbol: 'terraformNameOf',
    },
    publishedAs: [
      {
        kind: 'contract',
        at: 'contexts/configuration/application/contracts/terraform-names.contract.ts',
      },
    ],
    consumers: ['memory'],
    names: ['terraformNameOf', 'terraformMemoriesNameOf'],
    rederivedIn: [],
  },
  'station-success': {
    question: 'Did a run succeed at its station?',
    owner: 'insights',
    rule: {
      at: 'contexts/insights/domain/services/run-classification.ts',
      symbol: 'stationVerdictOf',
    },
    publishedAs: [
      { kind: 'port', at: `${INSIGHTS_PORTS}/run-acceptance.port.ts` },
      { kind: 'port', at: `${INSIGHTS_PORTS}/settled-runs.port.ts` },
      { kind: 'port', at: `${INSIGHTS_PORTS}/station-run-usage.port.ts` },
      { kind: 'port', at: `${INSIGHTS_PORTS}/line-hand-offs.port.ts` },
      {
        kind: 'read-model',
        at: 'contexts/insights/infrastructure/persistence/drizzle/schemas/insights.schema.ts',
      },
    ],
    consumers: ['replays', 'maintenance'],
    names: ['stationVerdictOf', 'followedAtOf', 'sentBackOf'],
    rederivedIn: [],
  },
  'outside-cause': {
    question: "Was a send-back or stop not the agent's fault?",
    owner: 'maintenance',
    rule: {
      at: 'contexts/maintenance/domain/services/outside-cause.ts',
      symbol: 'outsideCauseOf',
    },
    publishedAs: [
      { kind: 'inverted-port', at: `${REPLAYS_PORTS}/corrected-runs.port.ts` },
      {
        kind: 'inverted-port',
        at: `${INSIGHTS_PORTS}/send-back-causes.port.ts`,
      },
      // Which run endings never count against their station: refused, setup, infrastructure and cancelled stops.
      { kind: 'inverted-port', at: `${INSIGHTS_PORTS}/run-endings.port.ts` },
    ],
    consumers: ['replays', 'insights'],
    names: ['causeReadOf', 'outsideCauseOf', 'STOPS_OUTSIDE', 'stopOutsideOf'],
    rederivedIn: [],
  },
  'working-copy-access': {
    question: 'May this person open the working copy of a task or a chat now?',
    owner: 'work',
    rule: {
      at: 'contexts/work/application/services/working-copy-targets.service.ts',
      symbol: 'WorkingCopyTargets',
    },
    publishedAs: [
      {
        kind: 'inverted-port',
        at: 'contexts/runners/application/ports/working-copy-access.port.ts',
      },
    ],
    consumers: ['runners'],
    names: ['WorkingCopyTargets'],
    rederivedIn: [],
  },
  'conflict-only-send-back': {
    question:
      'Was a run sent back only because its branch conflicts with its base, by a correction or by the line, which no replay meets?',
    owner: 'maintenance',
    rule: {
      at: 'contexts/maintenance/domain/services/conflict-only.ts',
      symbol: 'conflictOnlyRunsOf',
    },
    publishedAs: [
      { kind: 'inverted-port', at: `${REPLAYS_PORTS}/corrected-runs.port.ts` },
    ],
    consumers: ['replays'],
    names: [
      'conflictsOnlyWithBase',
      'conflictOnlyRunsOf',
      'returnedForBaseConflict',
      'movedOnForConflictAfterDoneOf',
    ],
    rederivedIn: [],
  },
  'base-moved': {
    question: "Did the base branch take work under the run's pushed head?",
    owner: 'github',
    rule: {
      at: 'contexts/github/domain/services/pushes-on-base.ts',
      symbol: 'baseMovedUnder',
    },
    publishedAs: [
      {
        kind: 'port',
        at: 'contexts/github/application/ports/branch-pushes.port.ts',
      },
    ],
    consumers: ['maintenance'],
    names: ['headsAgainstBase', 'baseMovedUnder'],
    rederivedIn: [
      {
        at: 'contexts/insights/domain/services/followed-run.ts',
        how: "Station success ties a base-moved conflict to a run by a timing window: after the run ends, before its work comes back. The owner's answer is for the head the conflict was read at, and Insights keeps no run's pushed heads.",
        tracked: 'R11-P3-34 (#1370, partly: it keeps the window)',
      },
    ],
  },
  correction: {
    question: "Did a person's or agent's correction fault a run's own work?",
    owner: 'maintenance',
    rule: {
      at: 'contexts/maintenance/domain/aggregates/correction.aggregate.ts',
      symbol: 'Correction',
    },
    publishedAs: [
      { kind: 'inverted-port', at: `${REPLAYS_PORTS}/corrected-runs.port.ts` },
      {
        kind: 'inverted-port',
        at: `${INSIGHTS_PORTS}/send-back-causes.port.ts`,
      },
    ],
    consumers: ['replays', 'insights'],
    names: [
      'faultsItsRun',
      'sendBackNotesOn',
      'sendBackNoteOf',
      'sentBackByPersonOf',
    ],
    rederivedIn: [],
  },
  calibration: {
    question: 'Is the station calibrated?',
    owner: 'replays',
    rule: {
      at: 'contexts/replays/domain/services/calibration-status.ts',
      symbol: 'calibrationStatusOf',
    },
    publishedAs: [
      { kind: 'port', at: `${REPLAYS_PORTS}/station-search-requests.port.ts` },
      {
        kind: 'http',
        at: 'contexts/replays/application/queries/handlers',
      },
    ],
    consumers: ['maintenance'],
    names: [
      'calibrationStatusOf',
      'isEnoughToCalibrate',
      'measuresCalibration',
      'decidesFor',
      'uncalibratedCauseOf',
      'sentBackLaterOf',
    ],
    rederivedIn: [],
  },
  'search-plan': {
    question:
      'How big is the search Spotlight plans, and what does its smallest plan cost?',
    owner: 'replays',
    rule: {
      at: 'contexts/replays/domain/services/sized-ceilings.ts',
      symbol: 'searchBudgetOf',
    },
    publishedAs: [
      {
        kind: 'http',
        at: 'contexts/replays/application/queries/handlers',
      },
    ],
    consumers: [],
    names: ['searchPlanOf', 'searchBudgetOf', 'calibrationPlanOf'],
    rederivedIn: [],
  },
  'monthly-budget': {
    question: "How much may a line's searches spend this month?",
    owner: 'replays',
    rule: {
      at: 'contexts/replays/domain/services/search-month.ts',
      symbol: 'monthCeilingsOf',
    },
    publishedAs: [
      {
        kind: 'http',
        at: 'contexts/replays/application/queries/handlers',
      },
    ],
    consumers: [],
    names: ['monthCeilingsOf', 'sizedSearchCeiling', 'SIZED_SEARCH_MONTH'],
    rederivedIn: [],
  },
  pattern: {
    question:
      'What recurring fault does a station show, and where does it stand?',
    owner: 'maintenance',
    rule: {
      at: 'contexts/maintenance/domain/aggregates/pattern.aggregate.ts',
      symbol: 'Pattern',
    },
    publishedAs: [
      { kind: 'inverted-port', at: `${REPLAYS_PORTS}/pattern-signals.port.ts` },
      { kind: 'inverted-port', at: `${REPLAYS_PORTS}/pattern-aims.port.ts` },
      { kind: 'inverted-port', at: `${REPLAYS_PORTS}/canary-patterns.port.ts` },
      { kind: 'inverted-port', at: `${REPLAYS_PORTS}/station-themes.port.ts` },
      {
        kind: 'inverted-port',
        at: `${REPLAYS_PORTS}/search-ask-titles.port.ts`,
      },
    ],
    consumers: ['replays'],
    names: ['PATTERN_STATES'],
    rederivedIn: [],
  },
  'waiting-reason': {
    question: 'Why is a pattern waiting, and on whom?',
    owner: 'maintenance',
    rule: {
      at: 'contexts/maintenance/domain/services/pattern-waiting-reason.ts',
      symbol: 'waitingReasonOf',
    },
    publishedAs: [
      {
        kind: 'http',
        at: 'contexts/maintenance/presentation/http/dto/maintenance.response.dto.ts',
      },
    ],
    consumers: [],
    names: ['waitingReasonOf'],
    rederivedIn: [],
  },
  'change-outcome': {
    question: 'Did a merged config change make the station better or worse?',
    owner: 'insights',
    rule: {
      at: 'contexts/insights/domain/services/change-outcome-verdicts.ts',
      symbol: 'measureOutcomesOf',
    },
    publishedAs: [
      { kind: 'port', at: `${INSIGHTS_PORTS}/config-change-verdicts.port.ts` },
      {
        kind: 'read-model',
        at: 'contexts/insights/infrastructure/persistence/drizzle/schemas/insights.schema.ts',
      },
    ],
    consumers: ['maintenance'],
    names: ['measureOutcomesOf', 'MIN_MEASURED_RUNS'],
    rederivedIn: [],
  },
  mergeability: {
    question: 'Does a pull request conflict with its base?',
    owner: 'github',
    rule: {
      at: 'contexts/github/domain/aggregates/pull-request.aggregate.ts',
      symbol: 'PullRequest',
    },
    publishedAs: [
      {
        kind: 'integration-event',
        at: `${EVENTS}/pull-request-conflicted.integration-event.ts`,
      },
    ],
    consumers: ['integrations', 'insights'],
    names: ['readMergeability'],
    rederivedIn: [],
  },
  pick: {
    question: "Which of a search's candidates goes forward, or why none does?",
    owner: 'replays',
    rule: {
      at: 'contexts/replays/domain/services/pending-pick.ts',
      symbol: 'pendingPickOf',
    },
    publishedAs: [
      {
        kind: 'integration-event',
        at: `${EVENTS}/search-settled.integration-event.ts`,
      },
      { kind: 'port', at: `${REPLAYS_PORTS}/station-search-requests.port.ts` },
    ],
    consumers: ['maintenance'],
    names: ['pendingPickOf'],
    rederivedIn: [],
  },
  canary: {
    question: 'Did a candidate config pass its canary on live work?',
    owner: 'replays',
    rule: {
      at: 'contexts/replays/domain/services/canary-reading.ts',
      symbol: 'canaryReadingOf',
    },
    publishedAs: [
      {
        kind: 'integration-event',
        at: `${EVENTS}/config-pull-request-settled.integration-event.ts`,
      },
      {
        kind: 'inverted-port',
        at: 'contexts/lines/application/ports/canary-terms.port.ts',
      },
    ],
    consumers: ['maintenance', 'lines'],
    names: ['canaryReadingOf', 'CANARY_PASSES', 'CANARY_SHARE_RANGE'],
    rederivedIn: [],
  },
  run: {
    question: 'What did a run do, and how did it end?',
    owner: 'runs',
    rule: {
      at: 'contexts/runs/application/contracts/run-failure.contract.ts',
      symbol: 'runEndingCauseOf',
    },
    publishedAs: [
      { kind: 'port', at: 'contexts/runs/application/ports/runs.port.ts' },
      {
        kind: 'integration-event',
        at: `${EVENTS}/run-ended.integration-event.ts`,
      },
    ],
    consumers: 'downstream',
    names: ['runEndingCauseOf', 'endedOnlyByCancel'],
    rederivedIn: [
      {
        at: 'contexts/insights/domain/value-objects/run-end.vo.ts',
        how: 'RunEnd.ran asks for the time-out by name instead of asking Runs whether only a cancellation ended the run.',
        tracked: 'fix queue',
      },
      {
        at: 'contexts/insights/domain/value-objects/run-ending.ts',
        how: 'TIMED_OUT_ENDINGS lists the endings with which a run that timed out counts as timed out, for RunFact.timedOut and the SQL readers, which Runs does not publish.',
        tracked: 'fix queue',
      },
      {
        at: 'contexts/insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql.ts',
        how: 'timedOut tells from the stored ending and failure which runs timed out, by the endings run-ending.ts lists, as RunFact.timedOut does for one run, since a query cannot call it.',
        tracked: 'fix queue',
      },
      {
        at: 'contexts/work/domain/services/trialability.ts',
        how: 'BEFORE_ITS_WORK lists the failures of a run whose agent did no work, which Runs does not publish. runSentBackAt does not ask it, so a run that was never provisioned still counts as sent back.',
        tracked: 'fix queue',
      },
    ],
  },
  'sent-back-run': {
    question: "Which run did a person's send-back send back?",
    owner: 'work',
    rule: {
      at: 'contexts/work/domain/services/run-sent-back.ts',
      symbol: 'runSentBackAt',
    },
    publishedAs: [
      {
        kind: 'port',
        at: 'contexts/work/application/ports/sent-back-runs.port.ts',
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/task-acted-on.integration-event.ts`,
      },
    ],
    // Maintenance hears the same event for what the person did, and doesn't ask which run it was.
    consumers: ['insights', 'maintenance'],
    names: ['runSentBackAt'],
    rederivedIn: [
      {
        at: 'contexts/insights/domain/aggregates/run-record.aggregate.ts',
        how: 'RunRecord.creditedWithActionAt: an action that names no run counts for the last run Insights heard the end of there. Work names the run of each message since #1496, so this is left for the actions that are no message, and for events from before it.',
        tracked: 'fix queue',
      },
    ],
  },
  'run-wait': {
    question:
      'Why does a queued run wait, and does it only wait its turn for a host or for room?',
    owner: 'runs',
    rule: {
      at: 'contexts/runs/domain/value-objects/run-waiting.ts',
      symbol: 'waitsItsTurn',
    },
    publishedAs: [
      { kind: 'port', at: 'contexts/runs/application/ports/run-facts.port.ts' },
      {
        kind: 'port',
        at: 'contexts/runs/application/ports/queued-waits.port.ts',
      },
      {
        kind: 'port',
        at: 'contexts/runs/application/ports/run-progress.port.ts',
      },
    ],
    consumers: 'downstream',
    names: ['currentWait', 'waitsItsTurn'],
    rederivedIn: [],
  },
  'archive-holder-gone': {
    question: 'Is the work that held a working copy archive deleted?',
    owner: 'work',
    rule: {
      at: 'contexts/work/application/events/handlers/let-go-archives-of-deleted-work.handler.ts',
      symbol: 'LetGoArchivesOfDeletedWork',
    },
    publishedAs: [
      {
        kind: 'inverted-port',
        at: 'contexts/runs/application/ports/gone-archive-holders.port.ts',
      },
    ],
    consumers: ['runs'],
    names: ['LetGoArchivesOfDeletedWork'],
    rederivedIn: [],
  },
  task: {
    question: 'Where is a task on its line, and who acts on it next?',
    owner: 'work',
    rule: {
      at: 'contexts/work/domain/aggregates/task.aggregate.ts',
      symbol: 'Task',
    },
    publishedAs: [
      {
        kind: 'port',
        at: 'contexts/work/application/ports/task-reader.port.ts',
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/task-passed.integration-event.ts`,
      },
    ],
    consumers: 'downstream',
    names: [],
    rederivedIn: [],
  },
  'model-key': {
    question:
      'Does the workspace have a model key that egress can inject and that this harness reads?',
    owner: 'secrets',
    rule: {
      at: 'contexts/secrets/domain/services/model-key-secrets.ts',
      symbol: 'ModelKeySecrets',
    },
    publishedAs: [
      {
        kind: 'port',
        at: 'contexts/secrets/application/ports/model-keys.port.ts',
      },
    ],
    consumers: ['work'],
    names: ['ModelKeySecrets', 'ModelProvider'],
    rederivedIn: [],
  },
  line: {
    question: "What are a line's stations and settings?",
    owner: 'lines',
    rule: {
      at: 'contexts/lines/domain/aggregates/line.aggregate.ts',
      symbol: 'Line',
    },
    publishedAs: [
      { kind: 'port', at: 'contexts/lines/application/ports/lines.port.ts' },
      {
        kind: 'integration-event',
        at: `${EVENTS}/line-changed.integration-event.ts`,
      },
    ],
    consumers: 'downstream',
    names: [],
    rederivedIn: [],
  },
  'pull-request': {
    question: "What is a pull request's state on GitHub?",
    owner: 'github',
    rule: {
      at: 'contexts/github/domain/aggregates/pull-request.aggregate.ts',
      symbol: 'PullRequest',
    },
    publishedAs: [
      {
        kind: 'port',
        at: 'contexts/github/application/ports/pull-request.port.ts',
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/pull-request-closed.integration-event.ts`,
      },
      {
        kind: 'integration-event',
        at: `${EVENTS}/pull-request-reopened.integration-event.ts`,
      },
    ],
    consumers: 'downstream',
    names: [],
    rederivedIn: [],
  },
};
