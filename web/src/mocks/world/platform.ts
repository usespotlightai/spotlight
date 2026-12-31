import type {
  LineResponseDto,
  StationResponseDto,
  TaskResponseDto,
  TaskRunResponseDto,
} from '@/lib/api';
import { hoursAgo } from '@/mocks/clock';
import { MAYA, PRIYA, SAM, TOM } from '@/mocks/world/people';
import { onGitHub } from '@/mocks/world/repositories';
import {
  OWN_POOL,
  PLATFORM_POOL,
  progressOfState,
} from '@/mocks/world/run-progress';
import { LINE_SEARCH, runStationOf, station } from '@/mocks/world/stations';

export const PLATFORM_ID = 'team_platform';
export const DELIVERY_ID = 'line_delivery';
export const INCIDENTS_ID = 'line_incidents';

const DELIVERY_STATIONS: StationResponseDto[] = [
  station({
    id: 'station_backlog',
    key: 'backlog',
    name: 'Backlog',
    position: 0,
    color: '#a3a8b0',
    kind: 'backlog',
  }),
  station({
    id: 'station_triage',
    key: 'triage',
    name: 'Triage',
    position: 1,
    color: '#93a1b5',
    description: 'Reproduces a report and decides what the fix needs.',
    harness: 'claude-code',
    model: 'haiku',
    effort: 'low',
    agentPrompt:
      '## Role\n\nReproduce the report on the task.\n\n- Name the failing path\n- Say what a fix needs, not how',
  }),
  station({
    id: 'station_spec',
    key: 'spec',
    name: 'Spec',
    position: 2,
    color: '#5c66d9',
    description: 'Turns a triaged task into a spec someone can build from.',
    harness: 'claude-code',
    model: 'opus',
    effort: 'medium',
    agentPrompt:
      '## Role\n\nWrite the spec for the task.\n\n- List what changes and what stays\n- Ask when the report is unclear',
    search: {
      ...LINE_SEARCH,
      enabled: false,
      agent: null,
      iterations: null,
      repeats: null,
      objective: null,
    },
  }),
  station({
    id: 'station_implementation',
    key: 'implementation',
    name: 'Implementation',
    position: 3,
    color: '#edc12b',
    description: 'Where a spec becomes a pull request.',
    harness: 'claude-code',
    model: 'sonnet',
    effort: 'high',
    agentPrompt:
      '## Role\n\nImplement the spec on the task. The workspace is on the task’s branch, and the spec says what the change must do and what it must leave alone.\n\n## Before you change code\n\n- Read the spec and the notes from earlier stations first\n- Read the tests that cover the change, and write the failing one before the fix\n- Read every file you change in full, not only the lines you alter\n- Read the project’s conventions where it writes them down: AGENTS.md, CLAUDE.md, CONTRIBUTING.md\n\n## While you change code\n\n- Keep the change small, and do only what the spec requires\n- Follow the patterns the codebase already has\n- Name things with the common industry term\n- Add no explanatory comments\n\n## Before you hand over\n\n- Run the type check, the linter and the tests that cover the change\n- Say in the note what the run could not do or check\n- Ask when the spec is unclear, and do not guess\n\n## When the change touches the database\n\n- Generate the migration with the project’s own command, and never edit a generated migration by hand\n- Replace an old column or format outright, because the product has no users yet\n- Write no backfill, alias or fallback for old data\n- Run the migration against a fresh database before you hand over\n\n## When the change touches the web app\n\n- Reuse a shared component before you write a new one\n- Give every new page a loading, empty and error state\n- Add or update the story for each screen you change\n- Check the screen in light and dark mode, and at a narrow width\n\n## When the change touches the control plane\n\n- Name the bounded context that owns the change\n- Reach another context only through its application ports and integration events\n- Put code in the shared kernel only when several contexts use it today\n- Add an end-to-end test for each new endpoint\n\n## When a test fails\n\n- Read the failure in full before you change anything\n- Fix the cause, not the test, unless the test asserts the wrong thing\n- Say in the note which tests failed before your change and still fail\n- Do not skip, retry or loosen a flaky test to make it pass\n\n## When you commit\n\n- Write the message as a Conventional Commit, with the type and a short summary\n- Commit and push the change, and leave the pull request to Code Review\n- Keep unrelated changes out of the commit\n\n## When nothing needs to change\n\nIf the codebase already does what the spec wants, change no code. Hand the task to a person with `spotlight handover --next review --suggest done`. Say in the note where the codebase already does it, with the file and the function.',
    skills: ['grafana-dashboards'],
    tools: [
      {
        value: 'pull-request',
        called: 'pull-request',
        origin: 'built-in',
      },
      {
        value: 'grafana.search',
        called: 'grafana.search',
        origin: 'integration',
      },
    ],
    judge: {
      claims: [
        'The change does only what the spec requires',
        'The tests pass after the change',
        'The note says what the run could not do',
      ],
      passThreshold: 1,
      mustHold: [],
    },
    search: {
      ...LINE_SEARCH,
      ceiling: 20,
      agent: { harness: 'claude-code', model: 'opus', effort: 'high' },
      iterations: 4,
      repeats: null,
      objective: 'cost',
    },
    alerts: [
      {
        measure: 'sent_back_rate',
        risesBy: 0.2,
        above: null,
        fallsBy: null,
        below: null,
        over: 20,
      },
      {
        measure: 'cost_per_run',
        risesBy: null,
        above: 2,
        fallsBy: null,
        below: null,
        over: 10,
      },
      {
        measure: 'merged_rate',
        risesBy: null,
        above: null,
        fallsBy: 0.15,
        below: null,
        over: 20,
      },
    ],
  }),
  station({
    id: 'station_review',
    key: 'review',
    name: 'Code Review',
    position: 4,
    color: '#56b98d',
    description: 'Reviews the pull request before a person merges it.',
    harness: 'codex',
    model: 'gpt-5',
    effort: 'medium',
    agentPrompt:
      '## Role\n\nReview the pull request on the task.\n\n- Flag what would break in production\n- Approve only what you would merge',
    passesTo: ['station_spec', 'station_implementation'],
    ends: true,
  }),
  station({
    id: 'station_completed',
    key: 'completed',
    name: 'Completed',
    position: 5,
    color: '#a3a8b0',
    kind: 'completed',
  }),
];

const INCIDENT_STATIONS: StationResponseDto[] = [
  station({
    id: 'station_incoming',
    key: 'incoming',
    name: 'Incoming',
    position: 0,
    color: '#a3a8b0',
    kind: 'backlog',
  }),
  station({
    id: 'station_investigate',
    key: 'investigate',
    name: 'Investigate',
    position: 1,
    color: '#e5484d',
    description: 'Finds the cause of an alert from logs and dashboards.',
    harness: 'claude-code',
    model: 'sonnet',
    effort: 'high',
    skills: ['grafana-dashboards'],
    agentPrompt:
      '## Role\n\nFind the cause of the alert on the task.\n\n- Quote the log lines you rely on\n- Say how sure you are',
  }),
  station({
    id: 'station_mitigate',
    key: 'mitigate',
    name: 'Mitigate',
    position: 2,
    color: '#f76b15',
    description: 'Proposes the smallest change that stops the bleeding.',
    harness: 'claude-code',
    model: 'sonnet',
    effort: 'medium',
    ends: true,
  }),
  station({
    id: 'station_resolved',
    key: 'resolved',
    name: 'Resolved',
    position: 3,
    color: '#3fa66a',
    kind: 'completed',
  }),
];

export const PLATFORM_LINES: LineResponseDto[] = [
  {
    id: DELIVERY_ID,
    key: 'delivery',
    name: 'Delivery',
    stations: DELIVERY_STATIONS,
    reactions: [],
    repositories: [onGitHub('acme/api'), onGitHub('acme/worker')],
    source: { repository: 'acme/config', path: 'lines/delivery.tf' },
    defaultAgent: null,
    replayCheck: {
      maxRegressions: 0,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.05,
    },
    search: LINE_SEARCH,
  },
  {
    id: INCIDENTS_ID,
    key: 'incidents',
    name: 'Incidents',
    stations: INCIDENT_STATIONS,
    reactions: [],
    repositories: [onGitHub('acme/api'), onGitHub('acme/infra')],
    source: null,
    defaultAgent: null,
    replayCheck: null,
    search: LINE_SEARCH,
  },
];

const task = (
  over: Partial<TaskResponseDto> & {
    id: string;
    title: string;
    stationId: string;
  },
): TaskResponseDto => ({
  revision: 0,
  description: null,
  attachments: [],
  createdAt: hoursAgo(24),
  progress: null,
  awaitingReview: null,
  waitingForYou: false,
  yourMessage: 'message',
  finished: false,
  pullRequests: [],
  hold: null,
  runNotStarted: null,
  handMoves: [],
  blockedBy: [],
  blocks: [],
  related: [],
  blockable: false,
  startsOver: false,
  configurationChanged: [],
  createdBy: SAM,
  assignee: null,
  note: null,
  source: null,
  origin: 'person',
  ...over,
});

export const PLATFORM_TASKS: TaskResponseDto[] = [
  task({
    id: 'task_checkout',
    title: 'Flaky checkout test on CI',
    stationId: 'station_triage',
    createdBy: TOM,
    createdAt: hoursAgo(5),
    description:
      'The `checkout completes with a saved card` test fails about one run in five on CI, never locally.',
  }),
  task({
    id: 'task_rate_limits',
    title: 'Add rate limiting to the public API',
    stationId: 'station_spec',
    awaitingReview: { conversationId: 'task_rate_limits:0' },
    assignee: SAM,
    createdAt: hoursAgo(50),
    description:
      'Partners hit the public API in bursts. Limit each token to a fair share without breaking the dashboard.',
  }),
  task({
    id: 'task_retry_after',
    title: 'Send Retry-After with 503 responses',
    origin: 'maintenance',
    stationId: 'station_spec',
    awaitingReview: { conversationId: 'task_retry_after:0' },
    assignee: SAM,
    createdAt: hoursAgo(8),
    description:
      'Partners retry at once when the public API sheds load. Tell them when to come back.',
  }),
  task({
    id: 'task_retries',
    title: 'Drain the stuck retry queues',
    stationId: 'station_implementation',
    progress: 'in-progress',
    assignee: MAYA,
    createdAt: hoursAgo(30),
    description:
      'Webhook deliveries have been failing since the queue worker was redeployed on Friday.\n\n- Find the retry queues that contain jobs that never ran\n- Replay what can still be delivered\n- Stop retrying endpoints that answer `410 Gone`',
  }),
  task({
    id: 'task_billing',
    title: 'Reconcile open invoices after the retry drain',
    stationId: 'station_implementation',
    createdBy: PRIYA,
    createdAt: hoursAgo(28),
    runNotStarted: { harness: 'claude-code' },
  }),
  task({
    id: 'task_postgres',
    title: 'Upgrade the Postgres driver',
    stationId: 'station_review',
    awaitingReview: { conversationId: 'task_postgres:0' },
    assignee: MAYA,
    createdAt: hoursAgo(96),
    pullRequests: ['https://github.com/acme/api/pull/431'],
  }),
  task({
    id: 'task_tokens',
    title: 'Document runner token rotation',
    stationId: 'station_backlog',
    createdAt: hoursAgo(200),
  }),
  task({
    id: 'task_search',
    title: 'Speed up workspace search',
    stationId: 'station_completed',
    pullRequests: ['https://github.com/acme/api/pull/412'],
    createdAt: hoursAgo(400),
  }),
  task({
    id: 'task_latency',
    title: 'p99 latency alert on the payments API',
    stationId: 'station_investigate',
    progress: 'in-progress',
    createdBy: null,
    source: 'grafana',
    assignee: TOM,
    createdAt: hoursAgo(2),
    description:
      'Grafana fired `payments-api p99 > 800ms` at 09:12. It cleared twice and came back.',
  }),
  task({
    id: 'task_disk',
    title: 'Worker disk filling up on eu-west-1',
    stationId: 'station_resolved',
    createdBy: TOM,
    createdAt: hoursAgo(80),
  }),
];

const DELIVERY = DELIVERY_STATIONS;
const INCIDENTS = INCIDENT_STATIONS;

const run = (
  stations: readonly StationResponseDto[],
  over: Partial<TaskRunResponseDto> & {
    id: string;
    stationId: string;
    startedHoursAgo: number;
    durationHours: number;
  },
): TaskRunResponseDto => {
  const { stationId, startedHoursAgo, durationHours, ...rest } = over;

  return {
    state: 'completed',
    attempt: 1,
    exitCode: 0,
    startedAt: hoursAgo(startedHoursAgo),
    updatedAt: hoursAgo(startedHoursAgo - durationHours),
    harness: 'claude-code',
    image: null,
    ranOn: (rest.state ?? 'completed') === 'queued' ? null : OWN_POOL,
    waiting: null,
    station: runStationOf(stations, stationId),
    review: null,
    ...rest,
    driver: rest.driver ?? 'line',
    progress: progressOfState(rest.state ?? 'completed'),
    waitingForYou: false,
    yourMessage: 'message',
    stoppableByYou: false,
  };
};

export const PLATFORM_RUNS: Record<string, TaskRunResponseDto[]> = {
  task_checkout: [
    run(DELIVERY, {
      id: 'run_checkout_1',
      stationId: 'station_triage',
      state: 'claimed',
      exitCode: null,
      startedHoursAgo: 0.3,
      durationHours: 0.1,
    }),
  ],
  task_retry_after: [
    run(DELIVERY, {
      id: 'run_retry_after_1',
      stationId: 'station_spec',
      startedHoursAgo: 1,
      durationHours: 0.1,
      review: { state: 'pending', conversationId: 'task_retry_after:0' },
    }),
  ],
  task_rate_limits: [
    run(DELIVERY, {
      id: 'run_rate_limits_2',
      stationId: 'station_spec',
      startedHoursAgo: 3,
      durationHours: 0.4,
      review: { state: 'pending', conversationId: 'task_rate_limits:0' },
    }),
    run(DELIVERY, {
      id: 'run_rate_limits_1',
      stationId: 'station_triage',
      startedHoursAgo: 49,
      durationHours: 0.2,
    }),
  ],
  task_retries: [
    run(DELIVERY, {
      id: 'run_retries_3',
      stationId: 'station_implementation',
      state: 'claimed',
      ranOn: PLATFORM_POOL,
      exitCode: null,
      startedHoursAgo: 0.2,
      durationHours: 0.1,
    }),
    run(DELIVERY, {
      id: 'run_retries_2',
      stationId: 'station_spec',
      startedHoursAgo: 4,
      durationHours: 0.3,
      review: { state: 'answered', conversationId: 'task_retries:0' },
    }),
    run(DELIVERY, {
      id: 'run_retries_1',
      stationId: 'station_triage',
      startedHoursAgo: 6,
      durationHours: 0.1,
    }),
  ],
  task_billing: [
    run(DELIVERY, {
      id: 'run_billing_1',
      stationId: 'station_implementation',
      state: 'failed',
      ranOn: { kind: 'trust', key: 'build-cluster', platform: false },
      exitCode: 1,
      startedHoursAgo: 20,
      durationHours: 0.6,
    }),
  ],
  task_postgres: [
    run(DELIVERY, {
      id: 'run_postgres_3',
      stationId: 'station_review',
      harness: 'codex',
      startedHoursAgo: 8,
      durationHours: 0.3,
      review: { state: 'pending', conversationId: 'task_postgres:0' },
    }),
    run(DELIVERY, {
      id: 'run_postgres_fix',
      stationId: 'station_implementation',
      startedHoursAgo: 18,
      durationHours: 0.5,
    }),
    run(DELIVERY, {
      id: 'run_postgres_review',
      stationId: 'station_review',
      harness: 'codex',
      startedHoursAgo: 24,
      durationHours: 0.2,
    }),
    run(DELIVERY, {
      id: 'run_postgres_2',
      stationId: 'station_implementation',
      startedHoursAgo: 30,
      durationHours: 1.2,
    }),
    run(DELIVERY, {
      id: 'run_postgres_1',
      stationId: 'station_spec',
      startedHoursAgo: 90,
      durationHours: 0.4,
    }),
  ],
  task_search: [
    run(DELIVERY, {
      id: 'run_search_3',
      stationId: 'station_review',
      harness: 'codex',
      startedHoursAgo: 380,
      durationHours: 0.2,
    }),
    run(DELIVERY, {
      id: 'run_search_2',
      stationId: 'station_implementation',
      startedHoursAgo: 390,
      durationHours: 1.5,
    }),
  ],
  task_latency: [
    run(INCIDENTS, {
      id: 'run_latency_1',
      stationId: 'station_investigate',
      state: 'claimed',
      exitCode: null,
      startedHoursAgo: 0.5,
      durationHours: 0.2,
    }),
  ],
  task_disk: [
    run(INCIDENTS, {
      id: 'run_disk_2',
      stationId: 'station_mitigate',
      startedHoursAgo: 76,
      durationHours: 0.5,
    }),
    run(INCIDENTS, {
      id: 'run_disk_1',
      stationId: 'station_investigate',
      startedHoursAgo: 79,
      durationHours: 0.8,
    }),
  ],
};
