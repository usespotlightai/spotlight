import { randomUUID } from 'node:crypto';

import {
  CHANGE_STACK_GENERATOR,
  type ChangeStackGeneratorPort,
} from '@change-review/application/ports/change-stack-generator.port';
import { ExpireWaitingReviewWork } from '@change-review/application/services/expire-waiting-review-work.service';
import { WorkChangeStacks } from '@change-review/application/services/work-change-stacks.service';
import { DrizzlePushDiffRepository } from '@change-review/infrastructure/persistence/drizzle/repositories/push-diff.repository';
import { DrizzleStackCheckRepository } from '@change-review/infrastructure/persistence/drizzle/repositories/stack-check.repository';
import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  CHANGE_JUDGE_SESSIONS,
  type ChangeJudgeRequest,
  type ChangeJudgeSessionsPort,
} from '@replays/application/ports/change-judge-sessions.port';
import { SIDE_BY_SIDE_JUDGE_SESSIONS } from '@replays/application/ports/side-by-side-judge-sessions.port';
import { DeleteChangeJudgings } from '@replays/application/services/delete-change-judgings.service';
import { DispatchReplayRuns } from '@replays/application/services/dispatch-replay-runs.service';
import { WorkChangeJudgings } from '@replays/application/services/work-change-judgings.service';
import { WorkSideBySideJudgings } from '@replays/application/services/work-side-by-side-judgings.service';
import {
  taskComparisons,
  totalsOf,
} from '@replays/domain/services/replay-results';
import type { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import {
  WORKING_COPY_ARCHIVE_STORE,
  type WorkingCopyArchiveStorePort,
} from '@runs/application/ports/working-copy-archive-store.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import {
  ATTACHMENT_STORE,
  type AttachmentStorePort,
} from '@work/application/ports/attachment-store.port';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { acceptedByAPerson, journaledChange } from './support/accepted-runs';
import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns, noteEndedRunsOf } from './support/ended-runs';
import { eventually } from './support/eventually';
import { changing } from './support/harness-events';
import { scoredVerdict, tiedPairJudge } from './support/judges';
import { keptSet } from './support/kept-sets';
import {
  plannedCandidate,
  replayOf,
  startedReplay,
  writtenStation,
} from './support/replays';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const HOST = `host-scoring-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'s'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const DELIVERY = randomUUID();
const BUILD = randomUUID();
const SHIP = randomUUID();
const COMMIT = '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a';
const CLAIMS = [
  'It drains the queue in order.',
  'It keeps the oldest job first.',
  'It survives a restart.',
  'It tests the order.',
];

const attachmentStore = partial<AttachmentStorePort>({
  received: async () => [],
  stored: async () => true,
  taken: async () => undefined,
  open: async () => ({ bytes: new Uint8Array([1]), contentType: 'image/png' }),
});

const archiveStore: WorkingCopyArchiveStorePort = {
  grantUpload: async (archive) => ({
    url: `https://archives.test/${archive.id.value}`,
    headers: {},
  }),
  stored: async (archive) =>
    archive.location.kind === 'spotlight' ? archive.location : null,
  grantDownload: async (archive) =>
    `https://archives.test/${archive.id.value}?download`,
  remove: async () => {},
};

let drafts = 0;

const generator: ChangeStackGeneratorPort = {
  generate: async ({ diff }) => {
    drafts += 1;

    return {
      status: 'drafted' as const,
      usage: {
        inputTokens: 1_000,
        outputTokens: 100,
        cost: { amount: 0.02, currency: 'USD' },
      },
      cohorts: [
        {
          kind: 'change',
          title: 'Drain the queue',
          intent: 'Drain it in order',
          layers: [
            {
              title: 'Drain in order',
              summary: 'Drains the queue oldest first',
              dependsOn: [],
              hunks: diff.hunks.map((each) => ({ hunk: each.id })),
              notes: [
                ...new Set(
                  diff.hunks.flatMap(
                    (each) => diff.fileOf(each.id)?.path ?? [],
                  ),
                ),
              ].map((path) => ({ path, note: 'Drains the queue' })),
              questions: [],
            },
          ],
        },
      ],
    };
  },
};

const SCORED = /score\((\d)\)/;

const INAPPLICABLE = /n\/a\((\d)\)/;

const requests: ChangeJudgeRequest[] = [];

const judge: ChangeJudgeSessionsPort = {
  roundOf: () => null,
  judge: async (request) => {
    requests.push(request);
    const scoredStep = request.steps.find((each) => SCORED.test(each.text));
    const value = Number(SCORED.exec(scoredStep?.text ?? '')?.[1] ?? 1);
    const inapplicable = INAPPLICABLE.exec(scoredStep?.text ?? '')?.[1];
    const verdict = scoredVerdict(
      value,
      CLAIMS,
      `It drains the queue as a ${value}.`,
      {
        steps: scoredStep ? [scoredStep.index] : [],
        hunks: request.hunks.slice(0, 1).map((each) => each.id),
      },
    );

    return {
      status: 'judged' as const,
      model: 'stub/judge',
      guidance: null,
      verdict: {
        ...verdict,
        claims: verdict.claims.map((each) => ({
          ...each,
          applies: String(each.index) !== inapplicable,
        })),
      },
    };
  },
};

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

const http = () => served(app);

const bearing = (token: string) => ({
  post: (path: string, body?: object) =>
    http()
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send(body ?? {}),
});

const diffOf = (line: string) =>
  [
    'diff --git a/queue.js b/queue.js',
    'index 1111111..2222222 100644',
    '--- a/queue.js',
    '+++ b/queue.js',
    '@@ -1 +1 @@',
    '-stall()',
    `+${line}`,
    '',
  ].join('\n');

interface Original {
  readonly taskId: string;
  readonly runId: string;
}

const anOriginal = async (): Promise<Original> => {
  const taskId = randomUUID();
  const runId = randomUUID();
  const archiveId = randomUUID();
  const at = new Date();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: BUILD,
    title: `Drain queue ${runId.slice(0, 4)}`,
    description: 'It stalls on restart.',
    originStationId: BUILD,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
    finishedAt: at,
    workingCopyReleasedAt: at,
  });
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
      handover: { options: ['ship'], noteLimit: 0 },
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
      stationId: BUILD,
      briefedTask: BriefedTask.of({
        stationId: StationId.of(BUILD),
        title: 'Drain the queue',
        description: 'It stalls on restart.',
        reviewing: null,
        attachments: [],
        notes: [],
        openReviewComments: [],
      }).parts,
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
  await acceptedByAPerson(
    app,
    {
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: DELIVERY,
      stationId: BUILD,
      taskId,
      runId,
    },
    at,
  );

  return { taskId, runId };
};

const proposed = async (prompt: string): Promise<string> =>
  plannedCandidate(app, DELIVERY, 'build', {
    ...(await writtenStation(app, DELIVERY, 'build')),
    prompt,
  });

interface Claimed {
  readonly token: string;
  readonly kind: 'run' | 'check';
  readonly runId: string;
  readonly stackId: string | null;
}

const runOfStack = async (stackId: string): Promise<string> => {
  const stack = firstOf(
    await db
      .select({ runId: schema.changeStack.runId })
      .from(schema.changeStack)
      .where(eq(schema.changeStack.id, stackId)),
  );

  return stack?.runId ?? '';
};

const claimed = async (): Promise<Claimed> => {
  const assignment = bodyOf<{
    token: string;
    work: {
      kind: 'run' | 'check';
      run: { id: string } | null;
      check: { stackId: string } | null;
    };
  }>(
    await http()
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${POOL_TOKEN}`)
      .send({ host: HOST, image: IMAGE })
      .expect(200),
  );

  return {
    token: assignment.token,
    kind: assignment.work.kind,
    runId:
      assignment.work.run?.id ??
      (assignment.work.check
        ? await runOfStack(assignment.work.check.stackId)
        : ''),
    stackId: assignment.work.check?.stackId ?? null,
  };
};

const entryOf = async (runId: string) => {
  const entry = firstOf(
    await db
      .select()
      .from(schema.replayEntry)
      .where(eq(schema.replayEntry.runId, runId)),
  );

  return entry;
};

const replayState = async (replayId: string) => {
  const row = firstOf(
    await db
      .select({ state: schema.replay.state })
      .from(schema.replay)
      .where(eq(schema.replay.id, replayId)),
  );

  return row?.state;
};

const processed = async () => {
  await app.get(WorkChangeStacks).processDue();
  await app.get(WorkChangeStacks).idle();
  await app.get(WorkChangeJudgings).processDue();
  await app.get(WorkChangeJudgings).idle();
  await app.get(WorkSideBySideJudgings).processDue();
  await app.get(WorkSideBySideJudgings).idle();
};

// The line's trials check out a repository, which needs a workspace connected to GitHub.
const connectedToGitHub = { isConnected: async () => true };

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(WORKING_COPY_ARCHIVE_STORE)
      .useValue(archiveStore)
      .overrideProvider(ATTACHMENT_STORE)
      .useValue(attachmentStore)
      .overrideProvider(CHANGE_STACK_GENERATOR)
      .useValue(generator)
      .overrideProvider(CHANGE_JUDGE_SESSIONS)
      .useValue(judge)
      .overrideProvider(SIDE_BY_SIDE_JUDGE_SESSIONS)
      .useValue(tiedPairJudge)
      .overrideProvider(WORKSPACE_CONNECTIONS)
      .useValue(connectedToGitHub),
  );
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `scoring-${randomUUID().slice(0, 8)}`,
  );

  await db.insert(schema.line).values({
    id: DELIVERY,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: 'delivery',
    name: 'Delivery',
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
    {
      id: BUILD,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'build',
      name: 'Build',
      position: 1,
      kind: 'work',
      harness: 'claude-code',
      agentPrompt: 'Build it.',
      diffs: true,
      check: 'npm test',
      judge: {
        claims: CLAIMS,
        passThreshold: 0.75,
      },
    },
    {
      id: SHIP,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'ship',
      name: 'Ship',
      position: 2,
      kind: 'work',
      harness: 'claude-code',
    },
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'completed',
      name: 'Completed',
      position: 3,
      kind: 'completed',
    },
  ]);
  await db.insert(schema.stationRoute).values({
    stationId: BUILD,
    toStationId: SHIP,
  });

  await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ key: 'hosts', labels: ['linux'], token: POOL_TOKEN })
    .expect(201);
  await http()
    .put(`/api/hosts/${HOST}`)
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({
      bootId: 'boot_1',
      name: 'scoring-box',
      release: '0.1.0',
      containerRuntime: 'docker',
      capacity: 8,
      running: [],
      images: [
        {
          image: IMAGE,
          isDefault: true,
          harnesses: [{ id: 'claude-code', models: [] }],
        },
      ],
    })
    .expect(200);
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('a replay at a station that checks and judges', () => {
  it('stacks each replay’s change without drafting it, checks it with the candidate’s own check, judges it against the change people accepted, and takes one worse attempt against one as noise', async () => {
    const first = await anOriginal();
    const second = await anOriginal();
    const setId = await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: BUILD },
      [first.runId, second.runId],
    );
    const candidate = await proposed('Build it, draining the queue in order.');

    const started = await startedReplay(app, setId, { candidate, amount: 5 });
    const id = started.id;
    const baselineId = present(started.baselineId);
    await eventually(async () => (await replayState(baselineId)) !== undefined);

    const plan = (replayId: string, original: string) => {
      const ofCandidate = replayId === id;
      const ofSecond = original === second.runId;

      return {
        score: ofCandidate ? (ofSecond ? 2 : 5) : 4,
        passes: !(ofCandidate && ofSecond),
      };
    };

    const both = [id, baselineId];
    const reported = new Set<string>();

    const finish = async (assignment: Claimed) => {
      const entry = await entryOf(assignment.runId);
      const { score } = plan(entry?.replayId ?? '', entry?.originalRunId ?? '');

      await bearing(assignment.token)
        .post(`/api/runs/${assignment.runId}/events`, {
          events: changing(
            // The judge excuses the worse run's last claim, which a first round cannot have.
            `Drained it: score(${score})${score === 2 ? ' n/a(3)' : ''}.`,
            'drain()',
          ),
        })
        .expect(204);
      await bearing(assignment.token)
        .post(`/api/runs/${assignment.runId}/change-stacks`, {
          diff: diffOf('drain()'),
          repository: 'api',
          base: COMMIT,
        })
        .expect(204);
      await bearing(assignment.token)
        .post(`/api/runs/${assignment.runId}/completion`, {
          exitCode: 0,
          outcome: 'ended',
          handover: { next: 'ship', note: 'Drained.' },
          sessionId: 'session_1',
        })
        .expect(204);
    };

    const check = async (assignment: Claimed) => {
      const entry = await entryOf(assignment.runId);
      const { passes } = plan(
        entry?.replayId ?? '',
        entry?.originalRunId ?? '',
      );

      expect(entry?.succeeded).toBeNull();
      expect(await replayState(entry?.replayId ?? '')).toBe('running');

      await bearing(assignment.token)
        .post(`/api/change-stacks/${assignment.stackId}/checks`, {
          steps: [
            {
              step: 'whole',
              passed: passes,
              output: passes ? 'ok' : '1 failing',
              durationMs: 900,
            },
          ],
        })
        .expect(204);
      reported.add(assignment.stackId ?? '');
    };

    const replayRunIds = async () =>
      (
        await db
          .select({ runId: schema.replayEntry.runId })
          .from(schema.replayEntry)
          .where(inArray(schema.replayEntry.replayId, both))
      ).flatMap((each) => (nonEmpty(each.runId) ? [each.runId] : []));

    const workWaiting = async () => {
      const runs = await replayRunIds();

      if (runs.length === 0) {
        return false;
      }

      const queued = await db
        .select({ id: schema.run.id })
        .from(schema.run)
        .where(
          and(inArray(schema.run.id, runs), eq(schema.run.state, 'queued')),
        );
      const checks = (
        await db
          .select({ stackId: schema.stackCheck.stackId })
          .from(schema.stackCheck)
          .where(
            and(
              inArray(schema.stackCheck.runId, runs),
              eq(schema.stackCheck.status, 'waiting'),
            ),
          )
      ).filter((each) => !reported.has(each.stackId));

      return queued.length > 0 || checks.length > 0;
    };

    const allScored = async () => {
      const entries = await db
        .select({ succeeded: schema.replayEntry.succeeded })
        .from(schema.replayEntry)
        .where(inArray(schema.replayEntry.replayId, both));

      return (
        entries.length === 4 && entries.every((each) => each.succeeded !== null)
      );
    };

    await eventually(async () => {
      await app.get(DispatchReplayRuns).processDue();
      await processed();

      if (await workWaiting()) {
        const assignment = await claimed();

        await (assignment.kind === 'run'
          ? finish(assignment)
          : check(assignment));
      }

      return allScored();
    }, 90_000);

    expect(reported.size).toBe(4);

    await eventually(
      async () =>
        (await replayState(id)) === 'finished' &&
        (await replayState(baselineId)) === 'finished',
    );

    const replay = await replayOf(app, id);
    const pastOrder = [first.runId, second.runId];
    const comparison = [
      ...taskComparisons(
        replay.outcome(),
        (await replayOf(app, baselineId)).outcome(),
      ),
    ].sort(
      (one, other) =>
        pastOrder.indexOf(one.original) - pastOrder.indexOf(other.original),
    );

    expect(replay.checked).toBe(true);
    expect(totalsOf(replay.outcome())).toMatchObject({
      scored: 2,
      unscored: 0,
      successRate: 0.5,
    });
    expect(
      comparison.map((each) => [
        each.original,
        each.regressed,
        each.scoreDelta === null
          ? null
          : Math.round(each.scoreDelta * 100) / 100,
        each.candidate[0]?.succeeded,
        each.baseline[0]?.succeeded,
      ]),
    ).toEqual([
      [first.runId, false, 0.2, true, true],
      [second.runId, false, -0.4, false, true],
    ]);

    const [steady, worse] = comparison.map((row) =>
      replay.entries.find((each) => each.original.value === row.original),
    );
    const spentOf = (spent: ModelSpent | null | undefined) =>
      spent && {
        spends: spent.spends.map((each) => ({
          amount: each.amount,
          currency: each.currency,
        })),
        unpriced: spent.unpriced,
      };

    expect(drafts).toBe(0);
    expect(spentOf(steady?.generationSpent)).toEqual({
      spends: [],
      unpriced: 0,
    });
    expect(worse?.checks).toMatchObject({
      state: 'failed',
      failedAt: ['the whole change'],
      why: null,
    });
    expect(worse?.verdict?.reference).toBe(true);
    expect(worse?.verdict?.value).toBeCloseTo(0.4);
    expect(worse?.verdict?.inapplicable).toEqual([]);
    expect(worse?.verdict?.passes).toBe(false);
    expect(worse?.reasons.map((each) => each.code)).toEqual([
      'check-failed',
      'judge-failed',
      'judge-failed',
      'judge-failed',
      'judge-failed',
      'judge-failed',
    ]);
    expect(steady?.verdict?.reference).toBe(true);
    expect(steady?.verdict?.value).toBe(1);
    expect(steady?.verdict?.passes).toBe(true);

    expect(
      requests.every(
        (each) =>
          each.reference.source !== 'accepted-handover' &&
          each.reference.hunks[0]?.lines.includes('+drainInOrder()'),
      ),
    ).toBe(true);
    expect(requests.every((each) => each.claims.join() === CLAIMS.join())).toBe(
      true,
    );

    const replayRuns = (
      await db
        .select({ runId: schema.replayEntry.runId })
        .from(schema.replayEntry)
        .where(inArray(schema.replayEntry.replayId, [id, baselineId]))
    ).flatMap((each) => (nonEmpty(each.runId) ? [each.runId] : []));

    expect(replayRuns).toHaveLength(4);
    expect(
      await db
        .select()
        .from(schema.runRecord)
        .where(inArray(schema.runRecord.runId, replayRuns)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(schema.changeJudging)
        .where(inArray(schema.changeJudging.runId, replayRuns)),
    ).toHaveLength(4);
    await app.get(DeleteChangeJudgings).ofTeam(team.teamId);
    expect(
      await db
        .select()
        .from(schema.changeJudging)
        .where(inArray(schema.changeJudging.runId, replayRuns)),
    ).toEqual([]);
    expect(
      (
        await db
          .select({ trial: schema.changeStack.trial })
          .from(schema.changeStack)
          .where(inArray(schema.changeStack.runId, replayRuns))
      ).map((each) => each.trial),
    ).toEqual([true, true, true, true]);
    expect(await db.select().from(schema.assistSession)).toEqual([]);
  }, 120_000);

  it('leaves unscored, not failed, a run whose check no runner took in time, though the judge failed it', async () => {
    const original = await anOriginal();
    const setId = await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: BUILD },
      [original.runId],
    );
    const candidate = await proposed('Build it, and time out its checks.');
    const started = await startedReplay(app, setId, { candidate, amount: 5 });
    const both = [started.id, present(started.baselineId)];
    const expiry = new ExpireWaitingReviewWork(
      app.get(DrizzleStackCheckRepository),
      app.get(DrizzlePushDiffRepository),
      { now: () => new Date(), sleep: async () => {} },
      { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    );

    const entries = () =>
      db
        .select()
        .from(schema.replayEntry)
        .where(inArray(schema.replayEntry.replayId, both));

    // Every check waiting in the workspace times out, and every queued run, this test's or one an earlier replay left, is claimed.
    const timedOut = async () => {
      await db
        .update(schema.stackCheck)
        .set({ waitingSince: new Date(Date.now() - 61 * 60_000) })
        .where(
          and(
            eq(schema.stackCheck.workspaceId, team.workspaceId.value),
            eq(schema.stackCheck.status, 'waiting'),
          ),
        );
      await expiry.processDue();
    };

    const runQueued = async () =>
      (
        await db
          .select({ id: schema.run.id })
          .from(schema.run)
          .where(
            and(
              eq(schema.run.workspaceId, team.workspaceId.value),
              eq(schema.run.state, 'queued'),
            ),
          )
      ).length > 0;

    await eventually(async () => {
      await app.get(DispatchReplayRuns).processDue();
      await processed();
      await timedOut();

      if (await runQueued()) {
        const assignment = await claimed();

        // A check that turned up since is let go unreported, to time out on the next turn.
        if (assignment.kind === 'check') {
          await db
            .update(schema.stackCheck)
            .set({ leaseExpiresAt: new Date(Date.now() - 60_000) })
            .where(eq(schema.stackCheck.stackId, assignment.stackId ?? ''));

          return false;
        }

        await bearing(assignment.token)
          .post(`/api/runs/${assignment.runId}/events`, {
            events: changing('Drained it: score(2).', 'drain()'),
          })
          .expect(204);
        await bearing(assignment.token)
          .post(`/api/runs/${assignment.runId}/change-stacks`, {
            diff: diffOf('drain()'),
            repository: 'api',
            base: COMMIT,
          })
          .expect(204);
        await bearing(assignment.token)
          .post(`/api/runs/${assignment.runId}/completion`, {
            exitCode: 0,
            outcome: 'ended',
            handover: { next: 'ship', note: 'Drained.' },
            sessionId: 'session_1',
          })
          .expect(204);
      }

      return (
        (await replayState(both[0] ?? '')) === 'finished' &&
        (await replayState(both[1] ?? '')) === 'finished'
      );
    }, 90_000);

    const scored = await entries();

    expect(scored).toHaveLength(2);

    for (const each of scored) {
      expect(each.succeeded).toBeNull();
      expect(each.reasons.map((reason) => reason.code)).toEqual(
        expect.arrayContaining(['check-skipped', 'judge-failed']),
      );
      expect(each.reasons[0]).toMatchObject({
        code: 'check-skipped',
        detail: 'queue-timeout',
      });
    }

    expect(totalsOf((await replayOf(app, started.id)).outcome())).toMatchObject(
      { scored: 0, unscored: 1 },
    );
  }, 120_000);
});

describe('a task run’s change', () => {
  it('is checked with the check its run was dispatched with, though its station’s check changed since', async () => {
    const taskId = randomUUID();
    const runId = randomUUID();

    // The replay above can leave a run queued once its entries are scored, and a claim may hand it out before
    // this run: claims take the first runs of each line, not the one run with the highest priority.
    const cancelled = await db
      .update(schema.run)
      .set({ state: 'cancelled', endedAt: new Date() })
      .where(eq(schema.run.state, 'queued'))
      .returning({ id: schema.run.id });

    await noteEndedRunsOf(
      db,
      cancelled.map((each) => each.id),
    );

    await db.insert(schema.task).values({
      id: taskId,
      branch: `feat/test-${taskId}`,
      openedFrom: 'person',
      workspaceId: team.workspaceId.value,
      stationId: BUILD,
      title: 'Retry uploads',
      originStationId: BUILD,
      createdById: team.owner.value,
      assigneeId: team.owner.value,
    });
    await insertRuns(db, {
      id: runId,
      workspaceId: team.workspaceId.value,
      ...requestedByTask(taskId, { teamId: team.teamId.value }),
      harness: 'claude-code',
      state: 'queued',
      spec: {
        checkouts: [
          {
            remote: 'spotlight:repository',
            path: 'api',
            branch: `feat/test-${taskId}`,
            setup: 'npm ci',
          },
        ],
        command: { executable: 'claude-agent-acp', args: [] },
        briefing: 'Retry uploads.',
        handover: { options: ['ship'], noteLimit: 0 },
        resume: {},
        diffs: true,
        check: 'npm test',
      },
    });
    await db.insert(schema.dispatch).values(
      aDispatch({
        runId,
        workspaceId: team.workspaceId.value,
        taskId,
        stationId: BUILD,
      }),
    );

    const leased = await claimed();
    expect(leased.runId).toBe(runId);

    await db
      .update(schema.station)
      .set({ check: 'npm run lint' })
      .where(eq(schema.station.id, BUILD));

    try {
      await bearing(leased.token)
        .post(`/api/runs/${runId}/change-stacks`, {
          diff: diffOf('retry(upload)'),
          repository: 'api',
          base: COMMIT,
        })
        .expect(204);

      const stack = firstOf(
        await db
          .select()
          .from(schema.changeStack)
          .where(eq(schema.changeStack.runId, runId)),
      );

      expect(stack?.checkCommand).toBe('npm test');
      expect(stack?.checkSetup).toBe('npm ci');
      expect(stack?.trial).toBe(false);
    } finally {
      await db
        .update(schema.station)
        .set({ check: 'npm test' })
        .where(eq(schema.station.id, BUILD));
    }
  });
});
