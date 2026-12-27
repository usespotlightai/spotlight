import { randomUUID } from 'node:crypto';

import {
  CHECK_RUNS,
  type CheckRunsPort,
  type HeadStateDto,
} from '@github/application/ports/check-runs.port';
import {
  GITHUB_WEBHOOKS,
  type GitHubWebhooksPort,
} from '@github/application/ports/github-webhooks.port';
import type { LineDefinitionStation } from '@lines/application/contracts/line-definition.contract';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { CHANGE_VERDICT_WINDOW_MS } from '@maintenance/domain/services/config-change-verdict';
import { SystemClock } from '@platform/time/system-clock';
import { HASH, type HashPort } from '@replays/application/ports/hash.port';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { JudgingPrices } from '@replays/application/services/judging-prices.service';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SIZED_SEARCH_MONTH } from '@replays/domain/value-objects/sized-search-month';
import { Sha256Hash } from '@replays/infrastructure/hashing/sha256-hash';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { and, eq, isNull } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import { TEST_USER_HEADER, usageDetectionLooked } from './app';
import { bodyOf } from './body';
import { eventually } from './eventually';
import { posted, said, spent, toolChanged } from './harness-events';
import { writtenStation } from './replays';
import * as schema from './schema';
import {
  app,
  bearing,
  claimedIn,
  drained,
  endedSearchRun,
  judged,
  leasedSearchRun,
  proposing,
  replayRow,
  searchOf,
  searchRow,
  CONFIG,
  db,
  github,
  GITHUB_ID_BASE,
  http,
  openSearchFlow,
  owner,
  team,
  teamPath,
  WITHIN,
} from './search-flow';

/**
 * One station, driven through every gate of the improvement loop with nobody
 * stepping in: live runs form a pattern, Spotlight asks for a search, calibrates
 * the station, admits the search on the line's default month, searches, holds
 * out, opens a config pull request, and measures the merged change on live runs.
 * Only the edges are fake: GitHub, the runner host and its agent runs, the
 * judge's verdicts, prices and the clock. A gate that refuses fails the test
 * with its own reason, so the next blocker names itself.
 */

const MINUTE_MS = 60 * 1000;

class ShiftedClock implements ClockPort {
  readonly #system = new SystemClock();
  #shiftMs = 0;

  now(): Date {
    return new Date(this.#system.now().getTime() + this.#shiftMs);
  }

  sleep(ms: number, cancelled?: AbortSignal): Promise<void> {
    return this.#system.sleep(ms, cancelled);
  }

  shifted(ms: number): void {
    this.#shiftMs += ms;
  }

  reset(): void {
    this.#shiftMs = 0;
  }
}

const clock = new ShiftedClock();

// r11-d's price, where a live run costs about 0.45 USD.
const JUDGE_SESSION_USD = 0.32;

// Fixes the held-out split, which a random search id otherwise draws: the planted fault's tasks and the others in turn.
const splitRanks = new Map<string, string>();
const ranked = (taskId: string, planted: boolean, index: number): void => {
  splitRanks.set(
    taskId,
    (index * 2 + (planted ? 0 : 1)).toString(16).padStart(64, '0'),
  );
};
const sha256 = new Sha256Hash();
const splitInOrder: HashPort = {
  sha256: (text) => {
    const parts = text.split(':');
    const rank = parts.length === 2 ? splitRanks.get(parts[1] ?? '') : null;

    return rank ?? sha256.sha256(text);
  },
};

const COMMIT = '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a';

const passing = async (): Promise<HeadStateDto> => ({
  commit: COMMIT,
  state: 'passing',
  checks: [
    {
      name: 'ci',
      state: 'passed',
      status: 'completed',
      conclusion: 'success',
      url: null,
    },
  ],
});

const checksPass: CheckRunsPort = {
  onHead: async () => ({ ...(await passing()), failed: [] }),
  headState: passing,
  branchState: passing,
  branchHead: async () => null,
  failedInSuite: async () => [],
  rerunFailedJobs: async () => {},
  publish: async () => {},
};

// The test files of one worker share this module, so each starts on the right time and with a GitHub connection of its own.
export const openImprovementLoop = (): void => {
  beforeAll(() => {
    clock.reset();
    installation = null;
  });

  openSearchFlow(
    (module) =>
      module
        .overrideProvider(CLOCK)
        .useValue(clock)
        .overrideProvider(HASH)
        .useValue(splitInOrder)
        .overrideProvider(CHECK_RUNS)
        .useValue(checksPass)
        .overrideProvider(JudgingPrices)
        .useValue({
          perSessionOf: async (_pricing: unknown, currency: string) =>
            Money.of(JUDGE_SESSION_USD, currency),
        }),
    { SPOTLIGHT_REPLAY_CALIBRATION: 'refuse', SPOTLIGHT_JUDGE_PROPOSALS: 'on' },
  );
};

const CLAIMS = [
  'It drains the queue in order.',
  'It keeps the oldest job first.',
  'It survives a restart.',
  'It tests the order.',
];

interface GoldenLine {
  readonly key: string;
  readonly id: string;
  readonly version: number;
  readonly file: string;
  readonly implementation: string;
  readonly review: string;
  readonly definition: Record<string, unknown>;
}

interface Planted {
  readonly model?: string;
  readonly effort?: string;
  readonly tools: readonly string[];
}

const stationsOf = (station: Planted) => [
  {
    key: 'backlog',
    name: 'Backlog',
    kind: 'backlog',
    tools: [],
    skills: [],
    passesTo: ['implementation'],
    ends: false,
    alerts: [],
  },
  {
    key: 'implementation',
    name: 'Implementation',
    kind: 'work',
    harness: 'claude-code',
    ...(station.model === undefined ? {} : { model: station.model }),
    ...(station.effort === undefined ? {} : { effort: station.effort }),
    prompt: 'Implement the task.',
    judge: { claims: CLAIMS, passThreshold: 1 },
    tools: [...station.tools],
    skills: [],
    diffs: false,
    decisions: false,
    memories: false,
    passesTo: ['ship'],
    ends: false,
    alerts: [],
  },
  {
    key: 'ship',
    name: 'Code Review',
    kind: 'work',
    harness: 'claude-code',
    prompt: 'Review the change.',
    tools: [],
    skills: [],
    diffs: false,
    decisions: false,
    memories: false,
    passesTo: ['implementation'],
    ends: true,
    alerts: [],
  },
  {
    key: 'completed',
    name: 'Completed',
    kind: 'completed',
    tools: [],
    skills: [],
    passesTo: [],
    ends: false,
    alerts: [],
  },
];

const terraformOf = (
  key: string,
  station: Planted,
): string => `resource "spotlight_line" "${key}" {
  key  = "${key}"
  name = "Golden ${key}"

  station {
    key       = "implementation"
    name      = "Implementation"
    kind      = "work"
    harness   = "claude-code"${station.model === undefined ? '' : `\n    model     = "${station.model}"`}${station.effort === undefined ? '' : `\n    effort    = "${station.effort}"`}
    prompt    = "Implement the task."
    tools     = ${JSON.stringify(station.tools)}
    passes_to = ["ship"]
    diffs     = false
    decisions = false
    memories  = false

    judge {
      claims = ${JSON.stringify(CLAIMS)}
    }
  }

  station {
    key       = "ship"
    name      = "Code Review"
    kind      = "work"
    harness   = "claude-code"
    prompt    = "Review the change."
    passes_to = ["implementation"]
    ends      = true
    diffs     = false
    decisions = false
    memories  = false
  }
}
`;

const definitionOf = (key: string, file: string, station: Planted) => ({
  key,
  name: `Golden ${key}`,
  repositories: [{ name: 'acme/api' }],
  // No search, maintenance or canary block: Spotlight's defaults.
  source: { repository: CONFIG, path: file },
  stations: stationsOf(station),
  reactions: [],
});

interface LineAnswer {
  readonly id: string;
  readonly version: number;
}

const stationIdOf = async (lineId: string, key: string): Promise<string> => {
  const found = firstOf(
    await db
      .select({ id: schema.station.id })
      .from(schema.station)
      .where(
        and(eq(schema.station.lineId, lineId), eq(schema.station.key, key)),
      ),
  );

  if (!found) {
    throw new Error(`the line has no ${key} station`);
  }

  return found.id;
};

const createdLine = async (
  key: string,
  station: Planted,
): Promise<GoldenLine> => {
  const file = `teams/golden/${key}.tf`;
  const definition = definitionOf(key, file, station);

  github.files.set(file, terraformOf(key, station));

  const answer = await http()
    .post(`/api/v1/resources/teams/${team.teamId.value}/lines`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .set('Spotlight-Source-Commit', 'c'.repeat(40))
    .send(definition);

  expect(answer.status, JSON.stringify(answer.body)).toBe(201);

  const created = bodyOf<LineAnswer>(answer);

  await eventually(
    async () =>
      (
        await db
          .select({ id: schema.workStation.stationId })
          .from(schema.workStation)
          .where(eq(schema.workStation.lineId, created.id))
      ).length === 4,
    WITHIN,
  );

  return {
    key,
    id: created.id,
    version: created.version,
    file,
    implementation: await stationIdOf(created.id, 'implementation'),
    review: await stationIdOf(created.id, 'ship'),
    definition,
  };
};

// The team's Terraform apply after a merge.
const applied = async (
  line: GoldenLine,
  station: Planted,
  commit: string,
): Promise<GoldenLine> => {
  const definition = definitionOf(line.key, line.file, station);
  const answer = await http()
    .put(`/api/v1/resources/lines/${line.id}`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('If-Match', `"${line.version}"`)
    .set('Spotlight-Source-Commit', commit)
    .send(definition);

  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  github.files.set(line.file, terraformOf(line.key, station));

  return { ...line, version: bodyOf<LineAnswer>(answer).version, definition };
};

interface LiveTask {
  readonly cost: number;
  readonly sentBack: boolean;
  // Left open, the task's runs read as succeeded only because Implementation handed them on.
  readonly merged?: boolean;
}

interface LiveRun {
  readonly taskId: string;
  readonly runId: string;
  readonly sentBack: boolean;
  readonly pullRequest: number;
  readonly merged: boolean;
}

const sandboxes = new Map<string, string>();

const outboxDelivered = async (): Promise<boolean> =>
  (
    await db
      .select({ eventId: schema.eventDelivery.eventId })
      .from(schema.eventDelivery)
      .where(
        and(
          isNull(schema.eventDelivery.deliveredAt),
          isNull(schema.eventDelivery.deadLetteredAt),
          eq(schema.eventDelivery.attempts, 0),
        ),
      )
      .limit(1)
  ).length === 0;

const CLAIM_PAUSE_MS = 25;

const claimedSoon = async (taskId: string) => {
  const deadline = Date.now() + WITHIN;

  for (;;) {
    const assignment = await claimedIn(sandboxes.get(taskId));

    if (assignment) {
      return assignment;
    }
    if (Date.now() > deadline) {
      throw new Error(`no run of task ${taskId} was queued`);
    }

    await new Promise((resolve) => setTimeout(resolve, CLAIM_PAUSE_MS));
  }
};

const runAt = async (taskId: string, stationId: string) => {
  const assignment = await claimedSoon(taskId);
  const dispatch = firstOf(
    await db
      .select({
        stationId: schema.dispatch.stationId,
        taskId: schema.dispatch.taskId,
      })
      .from(schema.dispatch)
      .where(eq(schema.dispatch.id, assignment.runId)),
  );

  expect(dispatch).toEqual({ stationId, taskId });

  if (assignment.sandboxId !== null) {
    sandboxes.set(taskId, assignment.sandboxId);
  }

  return assignment;
};

const hostRan = async (
  assignment: { token: string; runId: string },
  cost: number,
  handover: { next: string; note: string },
): Promise<void> => {
  const runner = bearing(assignment.token);

  await runner
    .post(`/api/runs/${assignment.runId}/image`, {
      image: `ghcr.io/acme/runner@sha256:${'a'.repeat(64)}`,
    })
    .expect(204);

  const restored = await runner.get(
    `/api/runs/${assignment.runId}/working-copy-archive`,
  );
  const started = await runner.post(
    `/api/runs/${assignment.runId}/starting-point`,
    {
      attempt: 1,
      archiveId:
        restored.status === 200 ? bodyOf<{ id: string }>(restored).id : null,
      checkouts: [{ path: 'api', commit: COMMIT }],
    },
  );

  expect(started.status, JSON.stringify(started.body)).toBe(204);
  await runner
    .post(`/api/runs/${assignment.runId}/events`, {
      events: posted(
        said(handover.note),
        toolChanged({
          id: 'call_1',
          title: 'Edit',
          status: 'completed',
          files: [
            {
              path: '/workspace/api/queue.js',
              operation: 'update',
              before: 'stall()\n',
              after: 'drainInOrder()\n',
            },
          ],
        }),
        spent(cost),
      ),
    })
    .expect(204);

  const granted = bodyOf<{ id: string }>(
    await runner
      .post(`/api/runs/${assignment.runId}/working-copy-archive`, {
        size: 1_024,
        sha256: 'a'.repeat(64),
      })
      .expect(201),
  );

  await runner
    .post(
      `/api/runs/${assignment.runId}/working-copy-archive/${granted.id}/complete`,
    )
    .expect(204);
  await runner
    .post(`/api/runs/${assignment.runId}/completion`, {
      exitCode: 0,
      outcome: 'ended',
      handover,
      sessionId: 'session_1',
    })
    .expect(204);
};

let installation: number | null = null;
let pullNumber = 100;

const gitHubSays = async (
  event: string,
  body: object,
  repository = 'acme/api',
): Promise<void> => {
  if (installation === null) {
    installation = 4_000_000 + Math.floor(Math.random() * 1_000_000);
    await db.insert(schema.githubConnection).values({
      workspaceId: team.workspaceId.value,
      installationId: String(installation),
      version: 1,
    });
  }

  await app.get<GitHubWebhooksPort>(GITHUB_WEBHOOKS).receive({
    headers: { 'x-github-event': event },
    body: {
      installation: { id: installation },
      repository: { full_name: repository },
      ...body,
    },
    raw: null,
  });
};

const pullOf = (taskId: string, number: number, over: object = {}) => ({
  id: 9_000 + number,
  number,
  html_url: `https://github.com/acme/api/pull/${number}`,
  title: `Task ${taskId.slice(0, 8)}`,
  body: null,
  state: 'open',
  merged: false,
  user: { login: 'spotlight-bot', type: 'Bot' },
  head: { ref: branchOf.get(taskId) },
  created_at: clock.now().toISOString(),
  updated_at: clock.now().toISOString(),
  additions: 4,
  deletions: 1,
  changed_files: 1,
  ...over,
});

const branchOf = new Map<string, string>();

const pullRequestOpened = async (taskId: string): Promise<number> => {
  const task = firstOf(
    await db
      .select({ branch: schema.task.branch })
      .from(schema.task)
      .where(eq(schema.task.id, taskId)),
  );

  branchOf.set(taskId, task?.branch ?? '');
  pullNumber += 1;
  await gitHubSays('pull_request', {
    action: 'opened',
    pull_request: pullOf(taskId, pullNumber),
  });

  return pullNumber;
};

const pullRequestMerged = async (taskId: string, number: number) => {
  const at = clock.now().toISOString();

  await gitHubSays('pull_request', {
    action: 'closed',
    pull_request: pullOf(taskId, number, {
      state: 'closed',
      merged: true,
      merged_at: at,
      closed_at: at,
      merge_commit_sha: randomUUID().replaceAll('-', '').padEnd(40, '0'),
      updated_at: at,
    }),
  });
};

const liveTask = async (line: GoldenLine, task: LiveTask): Promise<LiveRun> => {
  const added = bodyOf<{ id: string }>(
    await owner()
      .post(
        `${teamPath()}/lines/${line.id}/stations/${line.implementation}/tasks`,
        { title: `Drain the queue ${randomUUID().slice(0, 4)}` },
      )
      .expect(201),
  );
  const first = await runAt(added.id, line.implementation);

  await hostRan(first, task.cost, { next: 'ship', note: 'Implemented it.' });

  const pullRequest = await pullRequestOpened(added.id);

  if (task.sentBack) {
    await hostRan(await runAt(added.id, line.review), 0.05, {
      next: 'implementation',
      note: 'The order breaks on restart; fix it.',
    });
    await hostRan(await runAt(added.id, line.implementation), task.cost, {
      next: 'ship',
      note: 'Fixed the order.',
    });
  }

  await hostRan(await runAt(added.id, line.review), 0.05, {
    next: 'done',
    note: 'Approved.',
  });
  const merged = task.merged ?? true;

  if (merged) {
    await pullRequestMerged(added.id, pullRequest);
  }

  return {
    taskId: added.id,
    runId: first.runId,
    sentBack: task.sentBack,
    pullRequest,
    merged,
  };
};

// Replays pass, as the merged tasks they replay did, so the judge tracks live.
const drainedFor = async (variant: Variant): Promise<void> => {
  await drained(async (replayId) => {
    const replay = await replayRow(replayId);
    const candidate = firstOf(
      await db
        .select({ name: schema.replayCandidate.name })
        .from(schema.replayCandidate)
        .where(eq(schema.replayCandidate.id, replay?.candidateId ?? '')),
    );

    return {
      score: 5,
      cost:
        candidate?.name === variant.fix.name
          ? variant.fix.replayCost
          : variant.planted.cost,
    };
  });
};

const calibrationOf = async (line: GoldenLine) =>
  bodyOf<{ readonly status: string }>(
    await owner()
      .get(`${teamPath()}/stations/${line.implementation}/calibration`)
      .expect(200),
  );

interface ChangeOutcome {
  readonly stationId: string;
  readonly pullRequest: string | null;
  readonly closedAt: string | null;
  readonly collected: number;
  readonly measures: readonly {
    readonly measure: string;
    readonly verdict: string | null;
    readonly uncompared: string | null;
    readonly before: number | null;
    readonly after: number | null;
  }[];
}

const outcomesAt = async (
  line: GoldenLine,
): Promise<readonly ChangeOutcome[]> =>
  bodyOf<{ readonly outcomes: readonly ChangeOutcome[] }>(
    await owner()
      .get(`${teamPath()}/insights/config-change-outcomes`)
      .expect(200),
  ).outcomes.filter((each) => each.stationId === line.implementation);

const configPullRequestMerged = async (
  number: number,
  mergeCommit: string,
): Promise<void> => {
  const at = clock.now().toISOString();

  github.statuses.set(number, { state: 'merged', closedAt: new Date(at) });
  await gitHubSays(
    'pull_request',
    {
      action: 'closed',
      pull_request: {
        id: GITHUB_ID_BASE + number,
        number,
        html_url: `https://github.com/${CONFIG}/pull/${number}`,
        title: 'implementation',
        body: null,
        state: 'closed',
        merged: true,
        merged_at: at,
        closed_at: at,
        merge_commit_sha: mergeCommit,
        user: { login: 'spotlight-bot', type: 'Bot' },
        head: { ref: 'spotlight/search' },
        created_at: at,
        updated_at: at,
        additions: 1,
        deletions: 1,
        changed_files: 1,
      },
    },
    CONFIG,
  );
};

interface PatternRead {
  readonly id: string;
  readonly source: string;
  readonly detector: string | null;
  readonly stationId: string | null;
  readonly state: string;
  readonly summary: string;
  readonly waitingReason: string | null;
  readonly searchRefusal: { readonly reason: string } | null;
  readonly searchBlock: { readonly reason: string } | null;
  readonly searchEnd: {
    readonly reason: string;
    readonly waitsFor: string;
  } | null;
  readonly route: { readonly kind: string } | null;
  readonly changeVerdict: { readonly outcome: string } | null;
  readonly fixRevert: unknown;
  readonly verdictWait: unknown;
}

const patternsOf = async (line: GoldenLine): Promise<readonly PatternRead[]> =>
  bodyOf<{ readonly patterns: readonly PatternRead[] }>(
    await owner()
      .get(`${teamPath()}/lines/${line.id}/maintenance/patterns`)
      .expect(200),
  ).patterns;

const searchesAt = (stationId: string) =>
  db
    .select()
    .from(schema.replaySearch)
    .where(eq(schema.replaySearch.stationId, stationId));

const whyStalled = async (line: GoldenLine): Promise<string> => {
  const patterns = (await patternsOf(line)).map((each) => ({
    detector: each.detector,
    state: each.state,
    summary: each.summary,
    waitingReason: each.waitingReason,
    searchRefusal: each.searchRefusal?.reason ?? null,
    searchBlock: each.searchBlock?.reason ?? null,
    searchEnd: each.searchEnd,
    route: each.route?.kind ?? null,
    verdictWait: each.verdictWait,
    changeVerdict: each.changeVerdict,
    fixRevert: each.fixRevert,
  }));
  const schedule = firstOf(
    await db
      .select({
        lastSkipReason: schema.stationSearchSchedule.lastSkipReason,
        lastSkipAt: schema.stationSearchSchedule.lastSkipAt,
      })
      .from(schema.stationSearchSchedule)
      .where(eq(schema.stationSearchSchedule.stationId, line.implementation)),
  );
  const searches = (await searchesAt(line.implementation)).map((each) => ({
    id: each.id,
    state: each.state,
    trigger: each.trigger,
    stopReason: each.stopReason,
    aim: each.aim && {
      proof: each.aim.proof,
      reproduction: each.aim.reproduction,
    },
    pick: each.pick,
  }));
  const calibrations = (
    await db
      .select()
      .from(schema.stationCalibration)
      .where(eq(schema.stationCalibration.stationId, line.implementation))
  ).map((each) => ({
    runs: each.runs,
    succeeded: each.succeeded,
    pairedTasks: each.pairedTasks,
    discordantTasks: each.discordantTasks,
    sentBackRuns: each.sentBackRuns,
    sentBackSucceeded: each.sentBackSucceeded,
    sentBackTasks: each.sentBackTasks,
  }));
  const pullRequests = await db
    .select({
      state: schema.configPullRequest.state,
      candidateName: schema.configPullRequest.candidateName,
      searchId: schema.configPullRequest.searchId,
      judgeProposalId: schema.configPullRequest.judgeProposalId,
      closedBecause: schema.configPullRequest.closedBecause,
      errorMessage: schema.configPullRequest.errorMessage,
    })
    .from(schema.configPullRequest)
    .where(eq(schema.configPullRequest.stationId, line.implementation));

  return JSON.stringify(
    { patterns, schedule, searches, calibrations, pullRequests },
    null,
    1,
  );
};

const PAUSE_MS = 200;

// The steps that drive tens of live runs, with room for a loaded machine.
const LIVE_RUNS_MS = 420_000;

// A gate that drains a replay of tens of fake runs, with room for a loaded runner.
const REPLAY_RUNS_MS = 240_000;

const gate = async <T>(
  line: GoldenLine,
  name: string,
  opened: () => Promise<T | null | undefined | false>,
  tick: () => Promise<void> = async () => {},
  within = WITHIN,
): Promise<T> => {
  const deadline = Date.now() + within;

  for (;;) {
    await tick();

    const found = await opened();

    if (found !== null && found !== undefined && found !== false) {
      return found;
    }

    if (Date.now() > deadline) {
      throw new Error(`${name} stalled:\n${await whyStalled(line)}`);
    }

    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
};

// A replay gate fails at once on a stopped search, so the long wait only absorbs a loaded runner.
const whileSearching =
  <T>(
    line: GoldenLine,
    id: string,
    opened: () => Promise<T | null | undefined | false>,
  ) =>
  async (): Promise<T | null | undefined | false> => {
    const search = await searchRow(id);

    if (search?.state === 'stopped') {
      throw new Error(
        `the search stopped (${search.stopReason}):\n${await whyStalled(line)}`,
      );
    }

    return opened();
  };

interface Variant {
  readonly key: string;
  readonly letter: string;
  readonly title: string;
  readonly detector: string;
  readonly before: Planted & { readonly cost: number; readonly tasks: number };
  readonly planted: Planted & { readonly cost: number; readonly tasks: number };
  readonly fix: {
    readonly name: string;
    readonly hypothesis: string;
    readonly station: (block: LineDefinitionStation) => LineDefinitionStation;
    readonly replayCost: number;
  };
  readonly after: { readonly cost: number; readonly sentBackEvery: number };
  readonly verdict: 'better' | 'worse' | 'not-worse';
}

const DEAR: Planted = { model: 'claude-opus-4-5', effort: 'high', tools: [] };

const backOnTheDefaultModel = {
  name: 'default-model',
  hypothesis:
    'The dearer model buys nothing here; the default model is as good at a third of the cost.',
  station: ({
    model: _model,
    effort: _effort,
    ...rest
  }: LineDefinitionStation) => rest,
  replayCost: 0.15,
};

export const COST_REGRESSION: Variant = {
  key: 'golden-cost',
  letter: 'a',
  title:
    'a cost regression after a config change, at a station whose runs move on',
  detector: 'cost-outlier',
  // A station-wide pattern needs at least three of its tasks and three others searched.
  before: { tools: [], cost: 0.15, tasks: 18 },
  planted: { ...DEAR, cost: 0.45, tasks: 12 },
  fix: backOnTheDefaultModel,
  after: { cost: 0.15, sentBackEvery: 4 },
  verdict: 'better',
};

export const UNUSED_TOOL: Variant = {
  key: 'golden-tool',
  letter: 'b',
  title: 'an unused tool',
  detector: 'unused-skill',
  // The unused-tool detector wants the tool idle on 30 runs in a row.
  before: { tools: ['checks'], cost: 0.3, tasks: 15 },
  planted: { tools: ['checks'], cost: 0.3, tasks: 13 },
  fix: {
    name: 'without-checks',
    hypothesis:
      'No run ever calls the checks tool, so it only lengthens the prompt.',
    station: (block) => ({ ...block, tools: [] }),
    replayCost: 0.3,
  },
  after: { cost: 0.3, sentBackEvery: 4 },
  verdict: 'not-worse',
};

// The same regression and fix, but live runs after the merge cost more and come back more: the change made things worse.
export const WORSE_CHANGE: Variant = {
  ...COST_REGRESSION,
  key: 'golden-worse',
  letter: 'c',
  title: 'the bad case: a merged change that makes things worse',
  after: { cost: 0.9, sentBackEvery: 2 },
  verdict: 'worse',
};

export const improvementLoop = (variant: Variant): void => {
  describe(`(${variant.letter}) ${variant.title}`, () => {
    let line: GoldenLine;
    let pattern: PatternRead;
    let searchId: string;
    const live: LiveRun[] = [];
    let stalled: string | null = null;
    const step = (
      number: number,
      name: string,
      run: () => Promise<void>,
      timeout: number,
    ): void => {
      it(
        `${number}. ${name}`,
        async (context) => {
          expect.hasAssertions();

          if (stalled !== null) {
            context.skip(`after the stall at ${stalled}`);
          }

          // Cleared only once the step passed, so a step that times out stalls the ones after it too.
          stalled = `${number}. ${name}`;
          await run();
          stalled = null;
        },
        timeout,
      );
    };

    step(
      1,
      'a line on Spotlight’s defaults, with a station a fault is planted in',
      async () => {
        line = await createdLine(variant.key, variant.before);

        // Before the fault, the station's work moves on: a first run whose work came back reads on the sent-back side, which these fake replays never judge, so calibration would lack accepted tasks.
        for (let each = 0; each < variant.before.tasks; each += 1) {
          const run = await liveTask(line, {
            cost: variant.before.cost,
            sentBack: false,
          });

          ranked(run.taskId, false, each);
          live.push(run);
        }

        if (variant.planted.model !== variant.before.model) {
          line = await applied(line, variant.planted, 'd'.repeat(40));
        }

        for (let each = 0; each < variant.planted.tasks; each += 1) {
          const run = await liveTask(line, {
            cost: variant.planted.cost,
            sentBack: each % 4 === 1,
            merged: false,
          });

          ranked(run.taskId, true, each);
          live.push(run);
        }

        expect(live).toHaveLength(variant.before.tasks + variant.planted.tasks);
      },
      LIVE_RUNS_MS,
    );

    step(
      2,
      'forms the pattern by itself from the live runs',
      async () => {
        // Usage detection looks for new lines every 10 minutes.
        clock.shifted(11 * MINUTE_MS);
        pattern = await gate(
          line,
          `the ${variant.detector} pattern`,
          async () =>
            (await patternsOf(line)).find(
              (each) =>
                each.detector === variant.detector &&
                each.stationId === line.implementation,
            ),
          () => usageDetectionLooked(app),
        );

        expect(pattern.state).not.toBe('dismissed');

        // The team merges the planted tasks' pull requests once the pattern formed.
        for (const each of live.filter((run) => !run.merged)) {
          await pullRequestMerged(each.taskId, each.pullRequest);
        }

        await eventually(outboxDelivered, WITHIN);
        // Asked before they merged, the station refused the search for want of a replayable task; it asks again after an hour.
        clock.shifted(61 * MINUTE_MS);
      },
      120_000,
    );

    step(
      3,
      'asks for a search by itself, and calibrates the station on fake replays whose judging tracks live',
      async () => {
        const search = await gate(
          line,
          'the search request',
          async () => firstOf(await searchesAt(line.implementation)),
          async () => {
            await app.get(FollowThrough).processDue();
          },
        );

        searchId = search.id;
        expect(search.trigger).toBe('request');

        await gate(
          line,
          'calibration',
          whileSearching(line, searchId, async () =>
            firstOf(
              await db
                .select()
                .from(schema.stationCalibration)
                .where(
                  eq(schema.stationCalibration.stationId, line.implementation),
                ),
            ),
          ),
          () => drainedFor(variant),
          REPLAY_RUNS_MS,
        );

        const reading = await calibrationOf(line);

        expect(reading.status, JSON.stringify(reading)).toBe('tracks-live');
      },
      LIVE_RUNS_MS,
    );

    step(
      4,
      'admits the search within the line’s default monthly ceiling, sized from what a run and a judging session cost',
      async () => {
        const admitted = (
          await db
            .select()
            .from(schema.lineSearchBudget)
            .where(eq(schema.lineSearchBudget.lineId, line.id))
        ).flatMap((each) => each.admissions);
        const own = admitted.find((each) => each.searchId === searchId);

        const search = await searchRow(searchId);

        expect(own, await whyStalled(line)).toBeDefined();
        expect(own?.amount).toBeGreaterThan(0);
        expect(own).toMatchObject({
          amount: search?.ceilingAmount,
          currency: search?.ceilingCurrency,
        });
        expect(own?.amount).toBeLessThanOrEqual(SIZED_SEARCH_MONTH.least);
      },
      60_000,
    );

    step(
      5,
      'searches: an agent proposes the fix, its replays hold up, the hold-out confirms it, and Spotlight picks it',
      async () => {
        await gate(
          line,
          'the first iteration',
          whileSearching(
            line,
            searchId,
            async () => (await searchRow(searchId))?.state === 'searching',
          ),
          () => drainedFor(variant),
          REPLAY_RUNS_MS,
        );

        const agent = await leasedSearchRun(searchId, 1);
        const block = await writtenStation(app, line.id, 'implementation');

        await proposing(agent, {
          name: variant.fix.name,
          hypothesis: variant.fix.hypothesis,
          station: variant.fix.station(block),
        }).expect(201);
        await endedSearchRun(agent);

        await gate(
          line,
          'the search to finish and pick',
          whileSearching(
            line,
            searchId,
            async () => (await searchRow(searchId))?.pick ?? null,
          ),
          async () => {
            await app.get(AdvanceSearches).processDue();
            await drainedFor(variant);
            await judged();
          },
          REPLAY_RUNS_MS,
        );

        const read = await searchOf(searchId);

        expect(read.pick, await whyStalled(line)).toMatchObject({
          outcome: 'picked',
          name: variant.fix.name,
        });
      },
      // Two replay gates, so a stall reports why before the step times out.
      2 * REPLAY_RUNS_MS + 2 * WITHIN,
    );

    step(
      6,
      'opens a config pull request, which the team merges and applies, and measures the change on the runs after it',
      async () => {
        const pullRequest = await gate(
          line,
          'the config pull request',
          async () => {
            const row = firstOf(
              await db
                .select()
                .from(schema.configPullRequest)
                .where(eq(schema.configPullRequest.searchId, searchId)),
            );

            return row?.state === 'opened' ? row : null;
          },
        );

        expect(
          github.commits.some((each) =>
            each.files.some((file) => file.path === line.file),
          ),
        ).toBe(true);

        const mergeCommit = randomUUID().replaceAll('-', '').padEnd(40, 'e');

        if (pullRequest.number === null) {
          throw new Error(
            `the config pull request ${pullRequest.url} has no number`,
          );
        }

        await configPullRequestMerged(pullRequest.number, mergeCommit);
        await gate(
          line,
          'the merge of the config pull request',
          async () =>
            (
              await db
                .select({ state: schema.configPullRequest.state })
                .from(schema.configPullRequest)
                .where(eq(schema.configPullRequest.id, pullRequest.id))
            )[0]?.state === 'merged',
        );

        const merged = variant.fix.station(
          await writtenStation(app, line.id, 'implementation'),
        );

        line = await applied(
          line,
          { model: merged.model, effort: merged.effort, tools: merged.tools },
          mergeCommit,
        );

        // The outcome reads a window of 10 runs after the change.
        for (let each = 0; each < 10; each += 1) {
          live.push(
            await liveTask(line, {
              cost: variant.after.cost,
              sentBack: each % variant.after.sentBackEvery === 1,
            }),
          );
        }

        const outcome = await gate(
          line,
          'the outcome of the change',
          async () =>
            (await outcomesAt(line)).find(
              (each) =>
                each.closedAt !== null && each.pullRequest === pullRequest.url,
            ),
        );
        const cost = outcome.measures.find(
          (each) => each.measure === 'cost-per-successful-run',
        );

        expect(cost?.uncompared, JSON.stringify(outcome)).toBeNull();

        if (variant.verdict === 'not-worse') {
          expect(cost?.verdict, JSON.stringify(outcome)).not.toBeNull();
          expect(
            outcome.measures.filter(
              // A run's time is how long the fake host took on this machine, which the test does not set.
              (each) => each.verdict === 'worse' && each.measure !== 'run-time',
            ),
            JSON.stringify(outcome),
          ).toEqual([]);
        } else {
          expect(cost?.verdict, JSON.stringify(outcome)).toBe(variant.verdict);
        }
      },
      LIVE_RUNS_MS,
    );

    if (variant.verdict === 'worse') {
      step(
        7,
        'tells the team the merged change made things worse',
        async () => {
          const pullRequest = firstOf(
            await db
              .select({ url: schema.configPullRequest.url })
              .from(schema.configPullRequest)
              .where(eq(schema.configPullRequest.searchId, searchId)),
          );
          const notice = await gate(
            line,
            'the notice that the change is worse',
            async () =>
              (
                await db
                  .select()
                  .from(schema.notice)
                  .where(eq(schema.notice.teamId, team.teamId.value))
              ).find(
                (each) =>
                  each.form === 'advice' &&
                  each.subject.startsWith('config-change-outcome ') &&
                  each.externalUrl === pullRequest?.url &&
                  each.resolvedAt === null,
              ),
          );

          const number = pullRequest?.url?.split('/').pop();

          expect(notice.headline).toBe(
            `The Implementation station got worse after its config change in ${CONFIG}#${number}`,
          );
        },
        120_000,
      );

      step(
        8,
        'judges that the pattern’s fix did not hold, and reopens the pattern',
        async () => {
          // The pattern's own verdict compares the four weeks before the merge with the four after: let them pass.
          clock.shifted(CHANGE_VERDICT_WINDOW_MS + 61 * MINUTE_MS);
          const judged = await gate(
            line,
            'the verdict on the pattern’s fix',
            async () =>
              (await patternsOf(line)).find(
                (each) =>
                  each.detector === variant.detector &&
                  each.changeVerdict !== null,
              ),
            async () => {
              await app.get(FollowThrough).processDue();
            },
          );

          const verdict = judged.changeVerdict;

          // The pattern shows on every run after the merge, against fewer than half before.
          expect(verdict?.outcome, JSON.stringify(verdict)).toBe('worse');
          expect(judged.state, JSON.stringify(judged)).toBe('surfaced');
        },
        120_000,
      );

      // A search of the worse config is sized on its dearer runs, which the default month does not hold (R11-P3-45).
      step(
        9,
        'proposes reverting the change first, which the team merges and applies',
        async () => {
          const pick = firstOf(
            await db
              .select()
              .from(schema.configPullRequest)
              .where(eq(schema.configPullRequest.searchId, searchId)),
          );
          const revert = await gate(
            line,
            'the revert pull request',
            async () => {
              const row = firstOf(
                await db
                  .select()
                  .from(schema.configPullRequest)
                  .where(
                    eq(schema.configPullRequest.revertsId, pick?.id ?? ''),
                  ),
              );

              return row?.state === 'opened' ? row : null;
            },
          );
          const touching = github.commits.filter((each) =>
            each.files.some((file) => file.path === line.file),
          );
          const written = itemAt(touching, touching.length - 1);

          // The revert writes back the dearer model the change took out.
          expect(
            written?.files.find((file) => file.path === line.file)?.content,
          ).toContain(variant.planted.model);

          if (revert.number === null) {
            throw new Error(`the revert ${revert.url} has no number`);
          }

          const mergeCommit = randomUUID().replaceAll('-', '').padEnd(40, 'f');

          await configPullRequestMerged(revert.number, mergeCommit);
          await gate(
            line,
            'the merge of the revert',
            async () =>
              (
                await db
                  .select({ state: schema.configPullRequest.state })
                  .from(schema.configPullRequest)
                  .where(eq(schema.configPullRequest.id, revert.id))
              )[0]?.state === 'merged',
          );

          line = await applied(
            line,
            {
              model: variant.planted.model,
              effort: variant.planted.effort,
              tools: variant.planted.tools,
            },
            mergeCommit,
          );

          const undone = await gate(
            line,
            'the pick to read as reverted',
            async () =>
              firstOf(
                await db
                  .select({ revertedAt: schema.configPullRequest.revertedAt })
                  .from(schema.configPullRequest)
                  .where(eq(schema.configPullRequest.id, pick?.id ?? '')),
              )?.revertedAt ?? null,
          );

          expect(undone).toBeInstanceOf(Date);
        },
        120_000,
      );

      step(
        10,
        'searches the pattern again from the restored config, within the default month',
        async () => {
          // A refused ask is asked again after an hour.
          clock.shifted(61 * MINUTE_MS);

          const again = await gate(
            line,
            'the search after the revert',
            async () =>
              (await searchesAt(line.implementation)).find(
                (each) => each.id !== searchId,
              ),
            async () => {
              await app.get(FollowThrough).processDue();
            },
          );
          const admitted = (
            await db
              .select()
              .from(schema.lineSearchBudget)
              .where(eq(schema.lineSearchBudget.lineId, line.id))
          ).flatMap((each) => each.admissions);

          expect(
            admitted.find((each) => each.searchId === again.id),
            await whyStalled(line),
          ).toBeDefined();
        },
        180_000,
      );
    }
  });
};
