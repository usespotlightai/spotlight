import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { EventSubscribers } from '@platform/events/event-subscribers';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  STATION_THEMES,
  type StationTheme,
  type StationThemesPort,
} from '@replays/application/ports/station-themes.port';
import { JudgeOwnWork } from '@replays/application/services/judge-own-work.service';
import { SearchMonths } from '@replays/application/services/search-months.service';
import { ChangeJudged } from '@replays/domain/events/change-judged.event';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import { ChangeJudgingVersionConflictError } from '@replays/domain/exceptions/change-judging-version-conflict.error';
import { OwnWorkJudgmentVersionConflictError } from '@replays/domain/exceptions/own-work-judgment-version-conflict.error';
import { StationCalibrationVersionConflictError } from '@replays/domain/exceptions/station-calibration-version-conflict.error';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { DrizzleReplayJudgeSpends } from '@replays/infrastructure/persistence/drizzle/ledgers/replay-judge-spends.ledger';
import { DrizzleReplayOutcomes } from '@replays/infrastructure/persistence/drizzle/projections/replay-outcomes.projection';
import { DrizzleOwnWorkJudgmentRepository } from '@replays/infrastructure/persistence/drizzle/repositories/own-work-judgment.repository';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import {
  LINE_CHANGED,
  type LineChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/line-changed.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  decidedByAPerson,
  journaledChange,
  sentBackWithANote,
} from './support/accepted-runs';
import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { keptSet } from './support/kept-sets';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const DELIVERY = randomUUID();
const SENT_BACK = randomUUID();
const STRICT = randomUUID();
const RELAXED = randomUUID();
const NO_BETTER = randomUUID();
const HOLD = randomUUID();
const MIXED = randomUUID();
const STEADY = randomUUID();
const LATER = randomUUID();
const CHANGED = randomUUID();
const LOOSE = randomUUID();
const WAITING = randomUUID();
const COMMIT = '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a';
const TOKEN_HEADER = 'spotlight-workspace-token';
const CLAIMS = ['Does the task.', 'Adds a test.'];
const CHANGELOG_CLAIM = 'The change adds a CHANGELOG.md entry describing it.';
// A claim the fake judge marks one way, then the other, when it judges the same run twice.
const VAGUE_CLAIM =
  'The note says how the team will know when the change fails in production.';
const DAY_MS = 24 * 60 * 60_000;
// A judge that passes a run failing one claim in five: it checks the CHANGELOG, but cannot fail a run on it alone.
const FIVE_CLAIMS = [
  'Does the task.',
  'Adds a test.',
  'Keeps the API.',
  'Notes what it tested.',
  CHANGELOG_CLAIM,
];

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let planToken: string;

const themes = new Map<string, readonly StationTheme[]>();

const stationThemes: StationThemesPort = {
  at: async (_lineId, stationId) => themes.get(stationId.value) ?? [],
};

const taskOf = new Map<string, string>();

const http = () => served(app);

const calibrationPath = (stationId: string) =>
  `/api/teams/${team.teamId.value}/stations/${stationId}/calibration`;

const startedCalibration = async (stationId: string): Promise<string> =>
  present(
    bodyOf<{ measuringReplayId: string }>(
      await http()
        .post(calibrationPath(stationId))
        .set('Authorization', `Bearer ${planToken}`)
        .set('Spotlight-Client', 'cli/1.2.3')
        .send({})
        .expect(201),
    ).measuringReplayId,
  );

const aTask = async (stationId: string): Promise<string> => {
  const taskId = randomUUID();
  const at = new Date();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId,
    title: `Drain queue ${taskId.slice(0, 4)}`,
    description: 'It stalls on restart.',
    originStationId: stationId,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
    finishedAt: at,
    workingCopyReleasedAt: at,
  });

  return taskId;
};

const aRun = async (
  stationId: string,
  taskId: string,
  accepted: boolean,
  at: Date,
  runNumber = 1,
): Promise<string> => {
  const runId = randomUUID();
  const archiveId = randomUUID();

  await insertRuns(db, {
    id: runId,
    workspaceId: team.workspaceId.value,
    ...requestedByTask(taskId, { teamId: team.teamId.value }),
    harness: 'claude-code',
    state: 'completed',
    exitCode: 0,
    endedAt: at,
    spec: {
      checkouts: [
        {
          remote: 'spotlight:repository',
          path: 'api',
          branch: `feat/test-${taskId}`,
        },
      ],
      command: { executable: 'claude-agent-acp', args: [] },
      briefing: 'Drain the queue.',
      handover: { options: ['ship', 'review'], noteLimit: 0 },
      resume: {},
      startingPoint: true,
    },
    startedFromArchiveId: archiveId,
    startedFromCheckouts: [{ path: 'api', commit: COMMIT }],
    startedFromAttempt: 1,
    startedFromAt: at,
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      taskId,
      stationId,
      briefedTask: BriefedTask.of({
        stationId: StationId.of(stationId),
        title: 'Drain the queue',
        description: 'It stalls on restart.',
        reviewing: null,
        attachments: [],
        notes: [],
        openReviewComments: [],
      }).parts,
      orderedAt: at,
      endedAt: at,
    }),
  );
  await db.insert(schema.workingCopyArchive).values({
    id: archiveId,
    workspaceId: team.workspaceId.value,
    workingCopyKey: `work/task-${taskId}`,
    grantedToRunId: runId,
    size: 1_024,
    sha256: 'a'.repeat(64),
    grantedAt: at,
    completedAt: at,
  });
  await journaledChange(db, runId);
  taskOf.set(runId, taskId);
  const decided = {
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: DELIVERY,
    stationId,
    taskId,
    runId,
  };

  await decidedByAPerson(
    app,
    decided,
    accepted ? 'accepted' : 'sent-back',
    at,
    runNumber,
  );

  if (!accepted) {
    await sentBackWithANote(db, decided, at);
  }

  return runId;
};

const subscriber = (name: string) =>
  present(app.get(EventSubscribers).named(name));

const replayEnded = (replayId: string) =>
  new ReplayEnded(
    ReplayId.of(replayId),
    WorkspaceId.of(team.workspaceId.value),
    null,
    'finished',
  );

interface StationJudge {
  readonly claims: readonly string[];
  readonly passThreshold: number;
  readonly mustHold: readonly string[];
}

const storedVerdictOf = (
  judge: StationJudge,
  claimResults: readonly boolean[],
) => ({
  verdict: {
    reference: true,
    claimResults: [...claimResults],
    claims: [...judge.claims],
    passThreshold: judge.passThreshold,
    ...(judge.mustHold.length > 0 ? { mustHold: [...judge.mustHold] } : {}),
    model: 'stub/judge',
    reasons: [],
    guidance: null,
  },
  unjudged: null,
});

// Ends a calibration replay as the judge marked each run, each run succeeding as its verdict passes; judged again where secondMarksOf answers.
const judgedReplay = async (
  replayId: string,
  judge: StationJudge,
  marksOf: (original: string) => readonly boolean[],
  secondMarksOf?: (position: number) => readonly boolean[],
  proposes = true,
): Promise<void> => {
  // The judge's verdict on the work each first run people sent back handed over, while the replay runs, marked as its
  // replays are (R11-P3-18). The replay's start asked for it in the background too: one ask finds the other's judgments.
  const judgingOwnWork = app.get(JudgeOwnWork);

  await judgingOwnWork
    .replayStarted(ReplayId.of(replayId))
    .catch(async (error: unknown) => {
      if (
        !(error instanceof OwnWorkJudgmentVersionConflictError) &&
        !(error instanceof ChangeJudgingVersionConflictError)
      ) {
        throw error;
      }
      await judgingOwnWork.replayStarted(ReplayId.of(replayId));
    });
  for (const judgment of await app
    .get(DrizzleOwnWorkJudgmentRepository)
    .ofReplays([ReplayId.of(replayId)])) {
    if (judgment.isPending) {
      await judgingOwnWork.judged(
        judgment.original,
        JudgeVerdict.of({
          reference: true,
          claimResults: marksOf(judgment.original.value),
          claims: judge.claims,
          passThreshold: judge.passThreshold,
          mustHold: judge.mustHold,
          model: 'stub/judge',
          reasons: [],
          guidance: null,
        }),
      );
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .select({ id: schema.replay.id })
      .from(schema.replay)
      .where(eq(schema.replay.id, replayId))
      .for('update');
    const entries = await tx
      .select({
        position: schema.replayEntry.position,
        original: schema.replayEntry.originalRunId,
      })
      .from(schema.replayEntry)
      .where(eq(schema.replayEntry.replayId, replayId));

    for (const { position, original } of entries) {
      const verdict = JudgeVerdict.of({
        reference: true,
        claimResults: marksOf(original),
        claims: judge.claims,
        passThreshold: judge.passThreshold,
        mustHold: judge.mustHold,
        model: 'stub/judge',
        reasons: [],
        guidance: null,
      });

      await tx
        .update(schema.replayEntry)
        .set({
          runId: randomUUID(),
          queued: true,
          waiting: false,
          occupying: false,
          unconfirmed: false,
          result: 'completed',
          stopped: false,
          asked: false,
          next: 'ship',
          endedAt: new Date(),
          measured: true,
          steps: 10,
          ms: 60_000,
          changedLines: 4,
          harnessCostAmount: 0.25,
          harnessCostCurrency: 'USD',
          checks: { state: 'passed', failedAt: [], why: null },
          judging: storedVerdictOf(judge, verdict.claimResults),
          ...(secondMarksOf
            ? {
                secondJudging: storedVerdictOf(judge, secondMarksOf(position)),
              }
            : {}),
          succeeded: verdict.passes,
          reasons: verdict.reasonsAgainst.map((each) => ({
            code: 'judge-failed',
            detail: each.text,
            steps: [],
            hunks: [],
          })),
        })
        .where(
          sql`${schema.replayEntry.replayId} = ${replayId} and ${schema.replayEntry.position} = ${position}`,
        );
    }

    await tx
      .update(schema.replay)
      .set({
        state: 'finished',
        endedAt: new Date(),
        version: sql`${schema.replay.version} + 1`,
      })
      .where(eq(schema.replay.id, replayId));
  });
  // The set's health reads ended replays from their outcomes, as a saved replay leaves them.
  await app
    .get(DrizzleReplayOutcomes)
    .put(
      present(
        await app.get(DrizzleReplayRepository).find(ReplayId.of(replayId)),
      ),
    );

  const recording = () =>
    subscriber('replays.record-replay-calibration').handle(
      replayEnded(replayId),
      anOutboxRecord(),
    );

  // A verdict on own work delivered in the background may record the reading at the same moment; delivery tries again, as here.
  await recording().catch(async (error: unknown) => {
    if (!(error instanceof StationCalibrationVersionConflictError)) {
      throw error;
    }
    await recording();
  });
  if (proposes) {
    await subscriber('replays.propose-judge-claims').handle(
      replayEnded(replayId),
      anOutboxRecord(),
    );
  }
};

// Ends a calibration replay: every run passes the task, and a run fails "Adds a test." where its original is in `untested`.
const endedReplay = (
  replayId: string,
  untested: ReadonlySet<string>,
): Promise<void> =>
  judgedReplay(
    replayId,
    { claims: CLAIMS, passThreshold: 1, mustHold: [] },
    (original) => [true, !untested.has(original)],
  );

const heldPath = (stationId: string) =>
  `/api/teams/${team.teamId.value}/stations/${stationId}/held-judge-proposal/pull-request`;

const pullRequestsAt = (stationId: string) =>
  db
    .select({ proposal: schema.configPullRequest.judgeProposalId })
    .from(schema.configPullRequest)
    .where(eq(schema.configPullRequest.stationId, stationId));

const heldNoticesAt = (stationId: string) =>
  db
    .select({
      points: schema.notice.points,
      resolvedAt: schema.notice.resolvedAt,
    })
    .from(schema.notice)
    .where(
      and(
        eq(schema.notice.teamId, team.teamId.value),
        like(
          schema.notice.subject,
          `station-search ${stationId} judge-claims-held`,
        ),
      ),
    );

const proposalsAt = (stationId: string) =>
  db
    .select()
    .from(schema.judgeProposal)
    .where(eq(schema.judgeProposal.stationId, stationId));

// The fake judge marks the added claims on a run: met, or not; attempt 6 is a second mark of reworded claims.
const judgeMarked = async (
  runId: string,
  met: boolean | readonly boolean[],
  claims: readonly string[] = [CHANGELOG_CLAIM],
  attempt: 5 | 6 = 5,
): Promise<void> => {
  await subscriber('replays.record-judge-proposal-mark').handle(
    new ChangeJudged(
      RunId.of(runId),
      attempt,
      WorkspaceId.of(team.workspaceId.value),
      JudgeVerdict.of({
        reference: true,
        claimResults: typeof met === 'boolean' ? [met] : [...met],
        claims: [...claims],
        passThreshold: 1,
        model: 'stub/judge',
        reasons: [],
        guidance: null,
      }),
      new Date(),
    ),
    anOutboxRecord(),
  );
};

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

// Six tasks people accepted on their first run, six they sent back for a missing CHANGELOG entry; replays pass them all unless ended otherwise.
const sentBackForChangelog = async (
  stationId: string,
  ending: (replayId: string, sentBack: readonly string[]) => Promise<void> = (
    replayId,
  ) => endedReplay(replayId, new Set()),
  moreThemes: (
    sentBackTasks: readonly string[],
  ) => readonly StationTheme[] = () => [],
) => {
  const accepted: string[] = [];
  const sentBack: string[] = [];
  const sentBackTasks: string[] = [];

  for (let at = 0; at < 6; at += 1) {
    accepted.push(
      await aRun(stationId, await aTask(stationId), true, minutesAgo(30)),
    );
  }
  for (let at = 0; at < 6; at += 1) {
    const task = await aTask(stationId);

    sentBackTasks.push(task);
    sentBack.push(await aRun(stationId, task, false, minutesAgo(30)));
    await aRun(stationId, task, true, minutesAgo(10), 2);
  }

  themes.set(stationId, [
    aTheme(
      'missing-changelog-entry',
      'The change was made without adding a CHANGELOG.md entry describing it.',
      sentBackTasks,
      minutesAgo(5),
    ),
    ...moreThemes(sentBackTasks),
  ]);
  await keptSet(app, { workspaceId: team.workspaceId.value, stationId }, [
    ...accepted,
    ...sentBack,
  ]);

  const replayId = await startedCalibration(stationId);

  await ending(replayId, sentBack);

  return { replayId, sentBack };
};

const replayedRuns = (replayId: string) =>
  db
    .select({
      run: schema.replayEntry.runId,
      original: schema.replayEntry.originalRunId,
    })
    .from(schema.replayEntry)
    .where(eq(schema.replayEntry.replayId, replayId));

const aTheme = (
  key: string,
  summary: string,
  tasks: readonly string[],
  at: Date,
): StationTheme => ({
  id: `pat_${key}`,
  key,
  summary,
  surfaced: true,
  corrections: tasks.map((taskId) => ({ taskId, at })),
});

const searchOf = (monthlyCeiling: number, ceiling = 20) => ({
  enabled: true,
  monthlyCeiling,
  currency: 'USD',
  ceiling,
  period: '7d',
  onAlert: true,
  cooldown: '1h',
});

beforeAll(async () => {
  app = await openApp(
    (module) => module.overrideProvider(STATION_THEMES).useValue(stationThemes),
    { env: { SPOTLIGHT_JUDGE_PROPOSALS: 'on' } },
  );
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `judge-claims-${randomUUID().slice(0, 8)}`,
  );

  await db.insert(schema.line).values({
    id: DELIVERY,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: 'delivery',
    name: 'Delivery',
    replayCheck: {
      maxRegressions: 0,
      ceiling: 20,
      currency: 'USD',
      minGain: 0.05,
    },
    search: searchOf(100),
    source: { repository: 'acme/platform', path: 'teams/core/delivery.tf' },
  });
  await db.insert(schema.lineRepository).values({
    lineId: DELIVERY,
    repository: Repository.of('acme/api').value,
    setup: 'npm ci',
  });
  await insertStations(db, [
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'backlog',
      name: 'Backlog',
      position: 0,
      kind: 'backlog',
    },
    ...[
      { id: SENT_BACK, key: 'build', name: 'Build' },
      { id: STRICT, key: 'strict', name: 'Strict' },
      { id: RELAXED, key: 'relaxed', name: 'Relaxed' },
      { id: NO_BETTER, key: 'no-better', name: 'No better' },
      { id: MIXED, key: 'mixed', name: 'Mixed' },
      { id: LOOSE, key: 'loose', name: 'Loose' },
      { id: WAITING, key: 'waiting', name: 'Waiting' },
      {
        id: STEADY,
        key: 'steady',
        name: 'Steady',
        judge: { claims: [CLAIMS[0], VAGUE_CLAIM], passThreshold: 1 },
      },
      {
        id: LATER,
        key: 'later',
        name: 'Later',
        judge: { claims: [CLAIMS[0], VAGUE_CLAIM], passThreshold: 1 },
      },
      {
        id: CHANGED,
        key: 'changed',
        name: 'Changed',
        judge: { claims: [CLAIMS[0], VAGUE_CLAIM], passThreshold: 1 },
      },
      {
        id: HOLD,
        key: 'hold',
        name: 'Hold',
        judge: { claims: FIVE_CLAIMS, passThreshold: 0.8 },
      },
    ].map((each, at) => ({
      ...each,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      position: 1 + at,
      kind: 'work' as const,
      harness: 'claude-code',
      agentPrompt: 'Build it.',
      check: 'npm test',
      diffs: true,
      judge: { claims: CLAIMS, passThreshold: 1 },
      ...each,
    })),
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'completed',
      name: 'Completed',
      position: 12,
      kind: 'completed',
    },
  ]);

  const issued = await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/tokens`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ name: 'judge-claims-plan', scopes: ['plan'] });

  planToken = issued.headers[TOKEN_HEADER];
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('the judge learns what the team sends work back for (DOP-65)', () => {
  it('proposes a claim for a theme the judge passes, proves it on the calibration replays, and opens a config pull request for a person', async () => {
    const { replayId, sentBack } = await sentBackForChangelog(SENT_BACK);

    const [proving] = await proposalsAt(SENT_BACK);

    expect(proving).toMatchObject({
      stage: 'proving',
      added: [
        {
          claim: CHANGELOG_CLAIM,
          themes: [{ key: 'missing-changelog-entry', tasks: 6 }],
          mustHold: true,
        },
      ],
      removed: [],
      hardened: [],
      mustHold: [],
      before: { sentBackRuns: 6, sentBackSucceeded: 6 },
    });

    const marks = await db
      .select()
      .from(schema.changeJudging)
      .where(
        and(
          eq(schema.changeJudging.attempt, 5),
          eq(schema.changeJudging.teamId, team.teamId.value),
        ),
      );

    // The replays of accepted work, and the work people sent back itself: never a replay of that work (R11-P3-18).
    expect(marks).toHaveLength(18);
    expect(marks.filter((each) => sentBack.includes(each.runId))).toHaveLength(
      6,
    );
    expect(marks.every((each) => each.claims[0] === CHANGELOG_CLAIM)).toBe(
      true,
    );

    for (const { run, original } of await replayedRuns(replayId)) {
      if (!sentBack.includes(original)) {
        await judgeMarked(present(run), true);
      }
    }
    for (const original of sentBack) {
      await judgeMarked(original, false);
    }

    const [proposed] = await proposalsAt(SENT_BACK);

    expect(proposed).toMatchObject({
      stage: 'proposed',
      before: { runs: 12, succeeded: 12, sentBackSucceeded: 6 },
      after: {
        runs: 12,
        succeeded: 12,
        sentBackRuns: 6,
        sentBackSucceeded: 0,
        discordantTasks: 0,
      },
    });

    const [pullRequest] = await db
      .select()
      .from(schema.configPullRequest)
      .where(eq(schema.configPullRequest.stationId, SENT_BACK));

    expect(pullRequest).toMatchObject({
      judgeProposalId: present(proposed).id,
      searchId: null,
      candidateId: null,
      state: 'opening',
      repository: 'acme/platform',
      path: 'teams/core/delivery.tf',
    });

    await subscriber('replays.propose-judge-claims').handle(
      replayEnded(replayId),
      anOutboxRecord(),
    );
    expect(await proposalsAt(SENT_BACK)).toHaveLength(1);

    // Once merged and applied, its re-judging shows as its result among the team's config changes (R11-P3-10).
    // The version moves on, as a save does, so an opening already under way conflicts rather than writing over the merge.
    const applied = new Date();
    await db
      .update(schema.configPullRequest)
      .set({
        state: 'merged',
        open: false,
        dueAt: null,
        mergedAt: applied,
        appliedAt: applied,
        version: sql`${schema.configPullRequest.version} + 1`,
      })
      .where(eq(schema.configPullRequest.id, present(pullRequest).id));

    const changes = bodyOf<{ judgeChanges: readonly { stationId: string }[] }>(
      await http()
        .get(`/api/teams/${team.teamId.value}/insights/changes?period=7d`)
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );

    expect(
      changes.judgeChanges.filter((each) => each.stationId === SENT_BACK),
    ).toEqual([
      expect.objectContaining({
        appliedAt: applied.toISOString(),
        readings: [
          expect.objectContaining({ side: 'accepted', before: 1, after: 1 }),
          {
            side: 'sent-back',
            before: 1,
            after: 0,
            bar: 0.3,
            atMost: true,
            meets: true,
          },
          expect.objectContaining({ side: 'discordance' }),
        ],
      }),
    ]);

    // The line's later proposals open their own pull requests, so this one goes back to opening, also where the app's own worker already failed it and left the reason.
    const {
      state,
      open,
      dueAt,
      mergedAt,
      appliedAt,
      errorCode,
      errorMessage,
      errorAttribute,
      errorExpression,
      errorWanted,
    } = present(pullRequest);
    await db
      .update(schema.configPullRequest)
      .set({
        state,
        open,
        dueAt,
        mergedAt,
        appliedAt,
        errorCode,
        errorMessage,
        errorAttribute,
        errorExpression,
        errorWanted,
        version: sql`${schema.configPullRequest.version} + 1`,
      })
      .where(eq(schema.configPullRequest.id, present(pullRequest).id));
  }, 180_000);

  it('keeps a claim the judge fails accepted work on once people started correcting work for it, as the accepted runs are older than the standard', async () => {
    const accepted: string[] = [];
    const corrected: string[] = [];

    for (let at = 0; at < 10; at += 1) {
      accepted.push(
        await aRun(
          STRICT,
          await aTask(STRICT),
          true,
          new Date(Date.now() - 3 * DAY_MS),
        ),
      );
    }
    for (let at = 0; at < 3; at += 1) {
      corrected.push(await aTask(STRICT));
    }

    themes.set(STRICT, [
      aTheme(
        'change-without-test',
        'The agent submitted a code change without adding or updating a test that fails without it.',
        corrected,
        new Date(),
      ),
    ]);
    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: STRICT },
      accepted,
    );

    const replayId = await startedCalibration(STRICT);

    await endedReplay(replayId, new Set(accepted));
    // The hourly sweep may have started it first, and concludes it on its own.
    await expect
      .poll(async () => (await proposalsAt(STRICT))[0]?.stage)
      .toBe('declined');

    const [kept] = await proposalsAt(STRICT);

    expect(kept).toMatchObject({
      stage: 'declined',
      declined: 'kept',
      added: [],
      removed: [],
      kept: [
        {
          claim: 'Adds a test.',
          failed: 20,
          theme: { key: 'change-without-test', tasks: 3 },
          olderRuns: 10,
          runs: 10,
        },
      ],
    });
    expect(
      await db
        .select()
        .from(schema.configPullRequest)
        .where(eq(schema.configPullRequest.stationId, STRICT)),
    ).toEqual([]);
  }, 180_000);

  it('holds a change that only removes a claim when it read no work people sent back, and a person sends it anyway (R11-P3-20)', async () => {
    const accepted: string[] = [];

    for (let at = 0; at < 10; at += 1) {
      accepted.push(
        await aRun(RELAXED, await aTask(RELAXED), true, minutesAgo(30)),
      );
    }

    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: RELAXED },
      accepted,
    );
    await endedReplay(
      await startedCalibration(RELAXED),
      new Set(accepted.slice(0, 6)),
    );
    await expect
      .poll(async () => (await proposalsAt(RELAXED))[0]?.stage)
      .toBe('held');

    const [relaxed] = await proposalsAt(RELAXED);

    expect(relaxed).toMatchObject({
      stage: 'held',
      removed: [{ claim: 'Adds a test.', failed: 12 }],
      marks: [],
      pullRequestId: null,
      before: { runs: 20, succeeded: 8, sentBackRuns: 0 },
      after: { runs: 20, succeeded: 20 },
    });
    expect(await pullRequestsAt(RELAXED)).toEqual([]);
    await expect
      .poll(async () => heldNoticesAt(RELAXED))
      .toEqual([
        {
          points: [
            'Held: Spotlight read no work people sent back, so it can’t show the looser judge still fails it.',
            'Remove “Adds a test.”: replays of accepted work failed it 12 times, and no one corrects work for it.',
          ],
          resolvedAt: null,
        },
      ]);

    await http()
      .post(heldPath(RELAXED))
      .set('Authorization', `Bearer ${planToken}`)
      .set('Spotlight-Client', 'cli/1.2.3')
      .expect(204);

    expect((await proposalsAt(RELAXED))[0]).toMatchObject({
      stage: 'proposed',
      pullRequestId: expect.any(String) as unknown,
    });
    expect(await pullRequestsAt(RELAXED)).toEqual([
      { proposal: present(relaxed).id },
    ]);
    await expect
      .poll(async () => (await heldNoticesAt(RELAXED))[0]?.resolvedAt)
      .toBeInstanceOf(Date);
    // Nothing is held now, so there is nothing more to send.
    await http()
      .post(heldPath(RELAXED))
      .set('Authorization', `Bearer ${planToken}`)
      .set('Spotlight-Client', 'cli/1.2.3')
      .expect(409);
  }, 180_000);

  it('releases a held change once a later calibration reads work people sent back, and proposes it on that reading (R11-P3-20)', async () => {
    const accepted: string[] = [];

    for (let at = 0; at < 10; at += 1) {
      accepted.push(
        await aRun(LOOSE, await aTask(LOOSE), true, minutesAgo(30)),
      );
    }

    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: LOOSE },
      accepted,
    );
    await endedReplay(
      await startedCalibration(LOOSE),
      new Set(accepted.slice(0, 6)),
    );
    await expect
      .poll(async () => (await proposalsAt(LOOSE))[0]?.stage)
      .toBe('held');

    const [held] = await proposalsAt(LOOSE);

    // A later calibration that still reads no sent-back work holds the change afresh on it, in place of the earlier hold.
    await endedReplay(
      await startedCalibration(LOOSE),
      new Set(accepted.slice(0, 7)),
    );
    await expect
      .poll(async () =>
        (await proposalsAt(LOOSE)).map((each) => [each.id, each.stage]),
      )
      .toEqual(
        expect.arrayContaining([
          [present(held).id, 'released'],
          [expect.any(String) as unknown, 'held'],
        ]),
      );
    expect(
      (await proposalsAt(LOOSE)).filter((each) => each.stage === 'held'),
    ).toHaveLength(1);

    const newer = (await proposalsAt(LOOSE)).find(
      (each) => each.stage === 'held',
    );

    // The team reads the claims of the hold that waits now, which is the one it would send.
    expect(newer?.removed).not.toEqual(present(held).removed);
    await expect
      .poll(async () => heldNoticesAt(LOOSE))
      .toEqual([
        {
          points: [
            'Held: Spotlight read no work people sent back, so it can’t show the looser judge still fails it.',
            ...present(newer).removed.map(
              (each) =>
                `Remove “${each.claim}”: replays of accepted work failed it ${each.failed} times, and no one corrects work for it.`,
            ),
          ],
          resolvedAt: null,
        },
      ]);

    // Work people sent back for not doing the task: the judge fails it on "Does the task.", whatever it says of tests.
    const sentBack: string[] = [];

    for (let at = 0; at < 6; at += 1) {
      const task = await aTask(LOOSE);

      sentBack.push(await aRun(LOOSE, task, false, minutesAgo(20)));
      await aRun(LOOSE, task, true, minutesAgo(10), 2);
    }
    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: LOOSE },
      [...accepted, ...sentBack],
    );

    const untested = new Set(accepted.slice(0, 6));

    await judgedReplay(
      await startedCalibration(LOOSE),
      { claims: CLAIMS, passThreshold: 1, mustHold: [] },
      (original) =>
        sentBack.includes(original)
          ? [false, false]
          : [true, !untested.has(original)],
    );
    await expect
      .poll(async () =>
        (await proposalsAt(LOOSE)).map((each) => [each.id, each.stage]),
      )
      .toEqual(
        expect.arrayContaining([
          [present(held).id, 'released'],
          [expect.any(String) as unknown, 'proposed'],
        ]),
      );

    expect(
      (await proposalsAt(LOOSE)).filter((each) => each.stage === 'held'),
    ).toEqual([]);

    const proposed = (await proposalsAt(LOOSE)).find(
      (each) => each.stage === 'proposed',
    );

    expect(proposed).toMatchObject({
      removed: [
        { claim: 'Adds a test.', failed: expect.any(Number) as unknown },
      ],
      before: { sentBackRuns: 6, sentBackSucceeded: 0 },
      after: { sentBackRuns: 6, sentBackSucceeded: 0 },
    });
    expect(await pullRequestsAt(LOOSE)).toEqual([
      { proposal: present(proposed).id },
    ]);
    await expect
      .poll(async () => (await heldNoticesAt(LOOSE))[0]?.resolvedAt)
      .toBeInstanceOf(Date);
  }, 240_000);

  it('declines a claim whose marks move the reading away from live, and opens nothing', async () => {
    const { replayId, sentBack } = await sentBackForChangelog(NO_BETTER);

    for (const { run, original } of await replayedRuns(replayId)) {
      if (!sentBack.includes(original)) {
        await judgeMarked(present(run), false);
      }
    }
    for (const original of sentBack) {
      await judgeMarked(original, false);
    }

    const [declined] = await proposalsAt(NO_BETTER);

    expect(declined).toMatchObject({
      stage: 'declined',
      declined: 'no-better',
      after: { succeeded: 0, sentBackSucceeded: 0 },
    });
    expect(
      await db
        .select()
        .from(schema.configPullRequest)
        .where(eq(schema.configPullRequest.stationId, NO_BETTER)),
    ).toEqual([]);
  }, 180_000);
});

describe('must-hold claims (DOP-66)', () => {
  const sentBackWithoutChangelog =
    (judge: StationJudge) => (replayId: string, sentBack: readonly string[]) =>
      judgedReplay(replayId, judge, (original) =>
        FIVE_CLAIMS.map(
          (claim) => claim !== CHANGELOG_CLAIM || !sentBack.includes(original),
        ),
      );

  it('makes a claim people send work back for must-hold when the threshold lets that work through, and the station calibrates on-live once it is', async () => {
    const ordinary = {
      claims: FIVE_CLAIMS,
      passThreshold: 0.8,
      mustHold: [],
    };
    const { replayId, sentBack } = await sentBackForChangelog(
      HOLD,
      sentBackWithoutChangelog(ordinary),
    );

    // The last verdict on own work looks at the judge in the background too; the one that finds a change open at the
    // station first concludes on a later look, as the hourly sweep gives it.
    await expect
      .poll(async () => {
        await subscriber('replays.propose-judge-claims').handle(
          replayEnded(replayId),
          anOutboxRecord(),
        );
        return (await proposalsAt(HOLD))[0]?.stage;
      })
      .toBe('proposed');

    const [proposed] = await proposalsAt(HOLD);

    // Proved from the verdicts it has: no judge marks.
    expect(proposed).toMatchObject({
      stage: 'proposed',
      added: [],
      removed: [],
      hardened: [
        {
          claim: CHANGELOG_CLAIM,
          themes: [{ key: 'missing-changelog-entry', tasks: 6 }],
        },
      ],
      marks: [],
      before: { runs: 12, succeeded: 12, sentBackSucceeded: 6 },
      after: { runs: 12, succeeded: 12, sentBackSucceeded: 0 },
    });
    expect(
      await db
        .select({ proposal: schema.configPullRequest.judgeProposalId })
        .from(schema.configPullRequest)
        .where(eq(schema.configPullRequest.stationId, HOLD)),
    ).toEqual([{ proposal: present(proposed).id }]);

    // A person merges the pull request: the station's judge now holds the claim.
    await db
      .update(schema.station)
      .set({
        judge: {
          claims: FIVE_CLAIMS,
          passThreshold: 0.8,
          mustHold: [CHANGELOG_CLAIM],
        },
      })
      .where(eq(schema.station.id, HOLD));
    await db
      .delete(schema.configPullRequest)
      .where(eq(schema.configPullRequest.stationId, HOLD));

    const measuring = await startedCalibration(HOLD);
    const [candidate] = await db
      .select({ mustHold: schema.replayCandidate.mustHold })
      .from(schema.replay)
      .innerJoin(
        schema.replayCandidate,
        eq(schema.replayCandidate.id, schema.replay.candidateId),
      )
      .where(eq(schema.replay.id, measuring));

    expect(candidate).toEqual({ mustHold: [CHANGELOG_CLAIM] });

    await sentBackWithoutChangelog({
      ...ordinary,
      mustHold: [CHANGELOG_CLAIM],
    })(measuring, sentBack);

    const read = bodyOf<{
      status: string;
      reading: Record<string, unknown>;
    }>(
      await http()
        .get(calibrationPath(HOLD))
        .set('Authorization', `Bearer ${planToken}`)
        .set('Spotlight-Client', 'cli/1.2.3')
        .expect(200),
    );

    expect(read).toMatchObject({
      status: 'tracks-live',
      reading: {
        runs: 12,
        succeeded: 12,
        sentBackRuns: 6,
        sentBackSucceeded: 0,
        sentBackMeasure: 'own-work',
      },
    });

    const [failed] = await db
      .select({ reasons: schema.replayEntry.reasons })
      .from(schema.replayEntry)
      .where(
        and(
          eq(schema.replayEntry.replayId, measuring),
          eq(schema.replayEntry.succeeded, false),
        ),
      );

    expect(present(failed).reasons[0]).toMatchObject({
      code: 'judge-failed',
      detail: `failed must-hold claim: “${CHANGELOG_CLAIM}”`,
    });
  }, 240_000);
});

describe('proposing only the claims that help (DOP-67)', () => {
  it('leaves out a claim that fails work people accepted, and proposes the one that helps alone', async () => {
    const { replayId, sentBack } = await sentBackForChangelog(
      MIXED,
      (replayId) => endedReplay(replayId, new Set()),
      (sentBackTasks) => [
        aTheme(
          'unrebased-branch-conflicts-with-main',
          'The branch was handed off for review without rebasing on the latest main, so it conflicted with main again.',
          sentBackTasks,
          minutesAgo(5),
        ),
      ],
    );
    const [proving] = await proposalsAt(MIXED);
    const added = present(proving).added.map((each) => each.claim);

    expect(added).toHaveLength(2);
    expect(added[0]).toBe(CHANGELOG_CLAIM);

    // The CHANGELOG claim fails only sent-back work; the other fails every run.
    for (const { run, original } of await replayedRuns(replayId)) {
      if (!sentBack.includes(original)) {
        await judgeMarked(present(run), [true, false], added);
      }
    }
    for (const original of sentBack) {
      await judgeMarked(original, [false, false], added);
    }

    const [proposed] = await proposalsAt(MIXED);

    expect(proposed).toMatchObject({
      stage: 'proposed',
      after: { runs: 12, succeeded: 12, sentBackSucceeded: 0 },
      effects: [
        {
          claim: CHANGELOG_CLAIM,
          change: 'add',
          taken: true,
          after: { succeeded: 12, sentBackSucceeded: 0 },
        },
        {
          claim: added[1],
          change: 'add',
          taken: false,
          after: { succeeded: 0, sentBackSucceeded: 0 },
        },
      ],
    });
  }, 180_000);
});

describe('rewording the claims a judge marks differently twice (DOP-71)', () => {
  it('rewrites the claim that flips, proves the rewrite steady on runs judged twice, and opens a config pull request', async () => {
    const judge = {
      claims: [CLAIMS[0] ?? '', VAGUE_CLAIM],
      passThreshold: 1,
      mustHold: [],
    };
    const accepted: string[] = [];

    for (let at = 0; at < 10; at += 1) {
      accepted.push(
        await aRun(STEADY, await aTask(STEADY), true, minutesAgo(30)),
      );
    }

    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: STEADY },
      accepted,
    );

    const replayId = await startedCalibration(STEADY);

    // The second judging fails the vague claim on six of the twenty runs: the judge agrees with itself on 70%.
    await judgedReplay(
      replayId,
      judge,
      () => [true, true],
      (position) => [true, position >= 6],
    );
    await expect
      .poll(async () => (await proposalsAt(STEADY))[0]?.stage)
      .toBe('proving');

    const [proving] = await proposalsAt(STEADY);
    const rewrite = present(present(proving).tightened[0]).rewrite;

    expect(proving).toMatchObject({
      added: [],
      removed: [],
      hardened: [],
      tightened: [{ claim: VAGUE_CLAIM, flipped: 6 }],
    });
    expect(rewrite).toBe(
      `${VAGUE_CLAIM.slice(0, -1)}. It is met only when the note says so in so many words; anything implied, partial or left for the reader to infer does not meet it.`,
    );

    const marks = await db
      .select({
        attempt: schema.changeJudging.attempt,
        claims: schema.changeJudging.claims,
      })
      .from(schema.changeJudging)
      .innerJoin(
        schema.replayEntry,
        eq(schema.replayEntry.runId, schema.changeJudging.runId),
      )
      .where(
        and(
          eq(schema.replayEntry.replayId, replayId),
          sql`${schema.changeJudging.attempt} >= 5`,
        ),
      );

    expect(marks).toHaveLength(40);
    expect(new Set(marks.map((each) => each.attempt))).toEqual(new Set([5, 6]));
    expect(marks.every((each) => each.claims[0] === rewrite)).toBe(true);

    // The rewrite reads the same both times.
    for (const { run } of await replayedRuns(replayId)) {
      await judgeMarked(present(run), true, [rewrite], 5);
      await judgeMarked(present(run), true, [rewrite], 6);
    }

    const [proposed] = await proposalsAt(STEADY);

    expect(proposed).toMatchObject({
      stage: 'proposed',
      before: { runs: 20, succeeded: 20 },
      after: { runs: 20, succeeded: 20 },
      agreement: {
        before: { compared: 20, agreed: 14 },
        after: { compared: 20, agreed: 20 },
        flips: { before: 6, after: 0 },
      },
      effects: [
        {
          claim: VAGUE_CLAIM,
          change: 'tighten',
          taken: true,
          agreement: { flips: { before: 6, after: 0 } },
        },
      ],
    });
    expect(
      await db
        .select({ proposal: schema.configPullRequest.judgeProposalId })
        .from(schema.configPullRequest)
        .where(eq(schema.configPullRequest.stationId, STEADY)),
    ).toEqual([{ proposal: present(proposed).id }]);
  }, 180_000);

  it('reads the judge on a later replay without second judgings only once the proposal judged it twice, and says the gate reads older evidence meanwhile (DOP-75, DOP-76)', async () => {
    const judge = {
      claims: [CLAIMS[0] ?? '', VAGUE_CLAIM],
      passThreshold: 1,
      mustHold: [],
    };
    const accepted: string[] = [];

    for (let at = 0; at < 10; at += 1) {
      accepted.push(
        await aRun(LATER, await aTask(LATER), true, minutesAgo(30)),
      );
    }

    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: LATER },
      accepted,
    );

    const calibrated = await startedCalibration(LATER);

    await judgedReplay(
      calibrated,
      judge,
      () => [true, true],
      (position) => [true, position >= 6],
      false,
    );

    // A later calibration reads the station again; its second judgings are not back yet.
    const later = await startedCalibration(LATER);

    await judgedReplay(later, judge, () => [true, true]);

    const searchability = bodyOf<{
      searchable: boolean;
      caveat: string | null;
      reasons: { kind: string; todo: string; blocking: boolean }[];
    }>(
      await http()
        .get(`/api/teams/${team.teamId.value}/stations/${LATER}/searchability`)
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );

    expect(searchability).toMatchObject({
      searchable: false,
      caveat: null,
      reasons: [
        {
          kind: 'judge-unstable',
          blocking: true,
          todo: expect.stringMatching(
            /the two verdicts agreed for 14 of them \(70%\)\. Spotlight needs at least 80%\. These figures come from a replay that ended .+, before the station's newer reading \(.+\), whose runs are not judged twice yet\. The claims whose result changed most between the two verdicts: “The note says/,
          ) as unknown,
        },
      ],
    });

    // No rewrite is proved on the older replay: the proposal asks for the later one's runs to be judged twice.
    expect(await proposalsAt(LATER)).toEqual([]);
    expect(
      (
        await db
          .select({ second: schema.replayEntry.secondJudging })
          .from(schema.replayEntry)
          .where(eq(schema.replayEntry.replayId, later))
      ).every((each) => each.second !== null),
    ).toBe(true);

    // The second judgings of the later replay come back, with the vague claim flipping on six runs again. The version moves on, so a judging request still in flight cannot write over them.
    await db.transaction(async (tx) => {
      await tx
        .select({ id: schema.replay.id })
        .from(schema.replay)
        .where(eq(schema.replay.id, later))
        .for('update');
      await tx
        .update(schema.replayEntry)
        .set({
          secondJudging: sql`jsonb_build_object('verdict', (${schema.replayEntry.judging})->'verdict', 'unjudged', null)`,
        })
        .where(eq(schema.replayEntry.replayId, later));
      await tx
        .update(schema.replayEntry)
        .set({ secondJudging: storedVerdictOf(judge, [true, false]) })
        .where(
          sql`${schema.replayEntry.replayId} = ${later} and ${schema.replayEntry.position} < 6`,
        );
      await tx
        .update(schema.replay)
        .set({ version: sql`${schema.replay.version} + 1` })
        .where(eq(schema.replay.id, later));
    });
    await app
      .get(DrizzleReplayOutcomes)
      .put(
        present(
          await app.get(DrizzleReplayRepository).find(ReplayId.of(later)),
        ),
      );
    await subscriber('replays.propose-judge-claims').handle(
      replayEnded(later),
      anOutboxRecord(),
    );

    await expect
      .poll(async () => (await proposalsAt(LATER))[0]?.stage)
      .toBe('proving');
    expect((await proposalsAt(LATER))[0]).toMatchObject({
      replayId: later,
      tightened: [{ claim: VAGUE_CLAIM, flipped: 6 }],
    });
  }, 180_000);
});

describe('a judge changed after an unstable reading (DOP-77)', () => {
  const searchabilityOf = async () =>
    bodyOf<{
      searchable: boolean;
      caveat: string | null;
      reasons: { kind: string; todo: string; blocking: boolean }[];
    }>(
      await http()
        .get(
          `/api/teams/${team.teamId.value}/stations/${CHANGED}/searchability`,
        )
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );

  it('keeps the station from searching until a calibration judging runs twice reads the new judge, and counts that judging in the month', async () => {
    const judge = {
      claims: [CLAIMS[0] ?? '', VAGUE_CLAIM],
      passThreshold: 1,
      mustHold: [],
    };
    const accepted: string[] = [];

    for (let at = 0; at < 10; at += 1) {
      accepted.push(
        await aRun(CHANGED, await aTask(CHANGED), true, minutesAgo(30)),
      );
    }

    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: CHANGED },
      accepted,
    );
    await judgedReplay(
      await startedCalibration(CHANGED),
      judge,
      () => [true, true],
      (position) => [true, position >= 6],
      false,
    );

    // The team rewords the claim: the station's judge, and its fingerprint, change.
    const reworded = {
      ...judge,
      claims: [CLAIMS[0] ?? '', `${VAGUE_CLAIM} Say it in so many words.`],
    };

    await db
      .update(schema.station)
      .set({
        judge: { claims: reworded.claims, passThreshold: 1 },
      })
      .where(eq(schema.station.id, CHANGED));

    expect(await searchabilityOf()).toMatchObject({
      searchable: false,
      caveat: null,
      reasons: [
        {
          kind: 'judge-unstable',
          blocking: true,
          todo: expect.stringMatching(
            /\(70%\)\. Spotlight needs at least 80%\. These figures come from a replay that ended .+, under the config before the live one: the judge changed since, and no replay of the live config has judged runs twice yet\. Calibrate the station\. Until calibration is complete, the judge evaluates each run twice\.$/,
          ) as unknown,
        },
      ],
    });

    const measuring = await startedCalibration(CHANGED);
    const [started] = await db
      .select({ calibration: schema.replay.calibration })
      .from(schema.replay)
      .where(eq(schema.replay.id, measuring));

    expect(started).toEqual({ calibration: true });
    expect((await searchabilityOf()).reasons[0]?.todo).toMatch(
      /A calibration that judges runs twice is reading it now\. Spotlight looks again once that calibration ends\.$/,
    );

    await judgedReplay(
      measuring,
      reworded,
      () => [true, true],
      () => [true, true],
      false,
    );

    expect(
      (await searchabilityOf()).reasons.map((each) => each.kind),
    ).not.toContain('judge-unstable');

    const ledger = app.get(DrizzleReplayJudgeSpends);
    const months = app.get(SearchMonths);
    const lineId = LineId.of(DELIVERY);
    const before = await months.spendingOf(lineId, new Date(), 'USD');
    const spend = {
      workspaceId: WorkspaceId.of(team.workspaceId.value),
      purpose: 'replays.change-judge',
      key: randomUUID(),
      replayId: ReplayId.of(measuring),
      lineId,
      stationId: StationId.of(CHANGED),
      spent: Money.of(0.25, 'USD'),
      at: new Date(),
    };

    // A session reported twice counts once, at its last figure.
    await ledger.record({ ...spend, spent: Money.of(0.2, 'USD') });
    await ledger.record(spend);

    const after = await months.spendingOf(lineId, new Date(), 'USD');

    expect(
      after.replayJudging.amount - before.replayJudging.amount,
    ).toBeCloseTo(0.25);

    // Of a check's baseline, only judging its runs a second time: the month held that while the verdicts were out.
    await db
      .update(schema.replay)
      .set({ baseline: true, calibration: false })
      .where(eq(schema.replay.id, measuring));

    const none = await months.spendingOf(lineId, new Date(), 'USD');

    // The second try of its first judging, the first try of its second, and a session with another purpose.
    await ledger.record({
      ...spend,
      key: 'change-judging:run:1:2:tag',
      spent: Money.of(0.4, 'USD'),
    });
    await ledger.record({ ...spend, key: 'change-judging:run:2:1:tag' });
    await ledger.record({
      ...spend,
      purpose: 'replays.side-by-side-judge',
      key: 'change-judging:run:2:2:tag',
      spent: Money.of(0.8, 'USD'),
    });

    const second = await months.spendingOf(lineId, new Date(), 'USD');

    expect(second.replayJudging.amount - none.replayJudging.amount).toBeCloseTo(
      0.25,
    );

    // Of a check's replay of its candidate, nothing.
    await db
      .update(schema.replay)
      .set({ baseline: false, liveCandidate: false })
      .where(eq(schema.replay.id, measuring));

    const candidates = await months.spendingOf(lineId, new Date(), 'USD');

    expect(candidates.replayJudging.amount).toBeCloseTo(
      none.replayJudging.amount,
    );
  }, 180_000);
});

describe('a judge proposal the monthly search ceiling holds back (R11-P3-57)', () => {
  const searchabilityOf = async () =>
    bodyOf<{
      reasons: readonly { kind: string; todo: string }[];
      judgeWait: {
        kind: string;
        needed: { amount: number; currency: string };
        note: string;
      } | null;
    }>(
      await http()
        .get(
          `/api/teams/${team.teamId.value}/stations/${WAITING}/searchability`,
        )
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );

  const judgeWaitOf = async () => (await searchabilityOf()).judgeWait;

  // A search's own ceiling stays within the month.
  const monthlyCeiling = (amount: number) =>
    db
      .update(schema.line)
      .set({ search: searchOf(amount, Math.min(20, amount)) })
      .where(eq(schema.line.id, DELIVERY));

  const lineChanged = () => {
    const changed: LineChangedIntegrationEvent = {
      kind: LINE_CHANGED,
      lineId: DELIVERY,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      version: 2,
      lineKey: 'delivery',
      lineName: 'Delivery',
      deleted: false,
      stations: [],
      stationIds: [],
      sourceCommit: null,
    };

    return subscriber(
      'replays.wake-judge-waiting-on-month-of-changed-line',
    ).handle(changed, anOutboxRecord());
  };

  it('says what ceiling proves a waiting proposal, and proposes once the line raises it', async () => {
    try {
      // The calibration starts under the line's month; proving what it read would pass the month once the line lowers it to 2 USD.
      await sentBackForChangelog(WAITING, async (replayId) => {
        await monthlyCeiling(2);
        await endedReplay(replayId, new Set());
      });

      expect(await proposalsAt(WAITING)).toEqual([]);

      const waiting = present(await judgeWaitOf());

      expect(waiting.kind).toBe('proposal');
      expect(waiting.needed.amount).toBeGreaterThan(2);
      expect(waiting.note).toBe(
        `A judge proposal waits on the line's monthly search ceiling; raise monthly_ceiling to at least ${waiting.needed.amount.toFixed(2)} USD to prove it.`,
      );
      // The waiting proposal says what to do, so the reading asks for no judge fix by hand.
      expect(
        (await searchabilityOf()).reasons.map((each) => each.todo).join(' '),
      ).not.toContain('Then recalibrate the station.');
    } finally {
      await monthlyCeiling(100);
    }

    await lineChanged();

    expect(await proposalsAt(WAITING)).toMatchObject([{ stage: 'proving' }]);
    expect(await judgeWaitOf()).toBeNull();

    // Nothing waits any more, so the next change of the line proposes nothing twice.
    await lineChanged();

    expect(await proposalsAt(WAITING)).toHaveLength(1);
  }, 180_000);
});
