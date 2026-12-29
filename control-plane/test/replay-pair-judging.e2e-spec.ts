import { randomUUID } from 'node:crypto';

import {
  CHANGE_STACK_GENERATOR,
  type ChangeStackGeneratorPort,
} from '@change-review/application/ports/change-stack-generator.port';
import { WorkChangeStacks } from '@change-review/application/services/work-change-stacks.service';
import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import { RunAgentConfig } from '@insights/domain/value-objects/run-agent-config.vo';
import { RunEnd } from '@insights/domain/value-objects/run-end.vo';
import { RunLocation } from '@insights/domain/value-objects/run-location.vo';
import { DrizzleRunRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/run-record.repository';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { SystemClock } from '@platform/time/system-clock';
import {
  CHANGE_JUDGE_SESSIONS,
  type ChangeJudgeRequest,
  type ChangeJudgeSessionsPort,
} from '@replays/application/ports/change-judge-sessions.port';
import {
  SIDE_BY_SIDE_JUDGE_SESSIONS,
  type SideBySideJudgeRequest,
  type SideBySideJudgeSessionsPort,
} from '@replays/application/ports/side-by-side-judge-sessions.port';
import { DeleteSideBySideJudgings } from '@replays/application/services/delete-side-by-side-judgings.service';
import { DispatchReplayRuns } from '@replays/application/services/dispatch-replay-runs.service';
import { WorkChangeJudgings } from '@replays/application/services/work-change-judgings.service';
import { WorkSideBySideJudgings } from '@replays/application/services/work-side-by-side-judgings.service';
import {
  pairTallyOf,
  taskComparisons,
  totalsOf,
} from '@replays/domain/services/replay-results';
import type { JournalEntry } from '@runs/application/ports/run-journal.port';
import {
  WORKING_COPY_ARCHIVE_STORE,
  type WorkingCopyArchiveStorePort,
} from '@runs/application/ports/working-copy-archive-store.port';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { DrizzleRunJournal } from '@runs/infrastructure/persistence/drizzle/ledgers/run-journal.ledger';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import {
  ATTACHMENT_STORE,
  type AttachmentStorePort,
} from '@work/application/ports/attachment-store.port';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { eventually } from './support/eventually';
import { changing } from './support/harness-events';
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

const HOST = `host-pairing-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'s'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const DELIVERY = randomUUID();
const BUILD = randomUUID();
const SHIP = randomUUID();
const COMMIT = '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a';
const CLAIMS = [
  'It drains the queue.',
  'It keeps the order jobs came in.',
] as const;
const FAST = 'drainFast()';
const PLAIN = 'drain()';
const PREFERRED: Readonly<Record<string, 'win' | 'loss' | 'tie'>> = {
  'Drain queue first': 'win',
  'Drain queue second': 'loss',
  'Drain queue third': 'tie',
  'Drain queue fourth': 'tie',
  'Drain queue fifth': 'tie',
};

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

const generator: ChangeStackGeneratorPort = {
  generate: async ({ diff }) => ({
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
                diff.hunks.flatMap((each) => diff.fileOf(each.id)?.path ?? []),
              ),
            ].map((path) => ({ path, note: 'Drains the queue' })),
            questions: [],
          },
        ],
      },
    ],
  }),
};

const requests: ChangeJudgeRequest[] = [];

const judge: ChangeJudgeSessionsPort = {
  withdraw: async () => true,
  roundOf: () => null,
  judge: async (request) => {
    requests.push(request);
    const fast = request.hunks.some((each) =>
      each.lines.some((line) => line.includes(FAST)),
    );
    const cited = request.hunks.slice(0, 1).map((each) => each.id);

    return {
      status: 'judged' as const,
      model: 'stub/judge',
      guidance: null,
      verdict: {
        reference: {
          met: true,
          reasons: [{ text: 'It drains the queue.', steps: [], hunks: cited }],
        },
        claims: request.claims.map((claim, index) => ({
          index,
          applies: true,
          met: index === 0 || !fast,
          reasons: [{ text: `On "${claim}".`, steps: [], hunks: cited }],
        })),
      },
    };
  },
};

const pairRequests: SideBySideJudgeRequest[] = [];

const pairJudge: SideBySideJudgeSessionsPort = {
  roundOf: () => null,
  withdraw: async () => true,
  judgePair: async (request) => {
    pairRequests.push(request);
    const fastIsA = request.a.hunks.some((each) =>
      each.lines.some((line) => line.includes(FAST)),
    );
    const wanted = PREFERRED[request.title] ?? 'tie';
    const preferred =
      wanted === 'tie'
        ? ('tie' as const)
        : (wanted === 'win') === fastIsA
          ? ('A' as const)
          : ('B' as const);

    return {
      status: 'judged' as const,
      model: 'stub/pair-judge',
      verdict: {
        preferred,
        reasons: [
          {
            text: 'One drains in order, the other does not.',
            hunks: [request.a.hunks[0]?.id ?? '', request.b.hunks[0]?.id ?? ''],
          },
        ],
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

const anOriginal = async (title: string): Promise<Original> => {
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
    title,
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
        title,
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
  await new DrizzleRunJournal(new DrizzleContext(db), new SystemClock()).append(
    RunAttempt.of(RunId.of(runId), 1),
    changing('Drained it.', 'drainInOrder()').map((each): JournalEntry => ({
      ...each,
      at: new Date(each.at),
    })),
  );
  await app.get(DrizzleRunRecordRepository).add(
    RunRecord.empty(RunId.of(runId), team.workspaceId, TaskId.of(taskId))
      .recordEnd(
        RunEnd.of({
          location: RunLocation.of({
            teamId: team.teamId,
            lineId: LineId.of(DELIVERY),
            stationId: StationId.of(BUILD),
            taskId: TaskId.of(taskId),
          }),
          fingerprint: null,
          agentFingerprint: null,
          agentConfig: RunAgentConfig.of({
            harness: 'claude-code',
            model: null,
            effort: null,
            profileKey: null,
            repositories: [],
            skills: [],
          }),
          queuedAt: null,
          startedAt: null,
          endedAt: at,
          ending: 'completed',
          failure: null,
          runNumber: 1,
          queuedMs: 0,
          runningMs: 0,
        }),
      )
      .recordAction(PersonAction.of('accepted', at, UserId.of('user_actor'))),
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
      .useValue(pairJudge)
      .overrideProvider(WORKSPACE_CONNECTIONS)
      .useValue(connectedToGitHub),
  );
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `pairing-${randomUUID().slice(0, 8)}`,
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
        claims: [...CLAIMS],
        passThreshold: 0.5,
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
      name: 'pairing-box',
      bootId: 'boot_1',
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

describe('a search’s replay at a station whose judge goes by claims', () => {
  it('judges each run claim by claim, then sets each change blind beside the baseline’s for the same task and tallies wins, losses and ties', async () => {
    const originals = [
      await anOriginal('Drain queue first'),
      await anOriginal('Drain queue second'),
      await anOriginal('Drain queue third'),
      await anOriginal('Drain queue fourth'),
      await anOriginal('Drain queue fifth'),
    ];
    const setId = await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: BUILD },
      originals.map((each) => each.runId),
    );
    const candidate = await proposed('Build it, draining the queue fast.');

    const started = await startedReplay(app, setId, {
      candidate,
      amount: 5,
      ofSearch: true,
    });
    const id = started.id;
    const baselineId = present(started.baselineId);
    await eventually(async () => (await replayState(baselineId)) !== undefined);

    const both = [id, baselineId];
    const reported = new Set<string>();

    const finish = async (assignment: Claimed) => {
      const entry = await entryOf(assignment.runId);
      const line = entry?.replayId === id ? FAST : PLAIN;

      await bearing(assignment.token)
        .post(`/api/runs/${assignment.runId}/events`, {
          events: changing('Drained it.', line),
        })
        .expect(204);
      await bearing(assignment.token)
        .post(`/api/runs/${assignment.runId}/change-stacks`, {
          attempt: 1,
          diff: diffOf(line),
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
      await bearing(assignment.token)
        .post(`/api/change-stacks/${assignment.stackId}/checks`, {
          steps: [
            { step: 'whole', passed: true, output: 'ok', durationMs: 900 },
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

    const allPaired = async () => {
      const entries = await db
        .select({
          succeeded: schema.replayEntry.succeeded,
          replayId: schema.replayEntry.replayId,
          pairing: schema.replayEntry.pairing,
        })
        .from(schema.replayEntry)
        .where(inArray(schema.replayEntry.replayId, both));

      return (
        entries.length === 10 &&
        entries.every((each) => each.succeeded !== null) &&
        entries
          .filter((each) => each.replayId === id)
          .every((each) => each.pairing?.verdict)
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

      return allPaired();
    }, 120_000);

    const replay = await replayOf(app, id);
    const baseline = await replayOf(app, baselineId);
    const comparison = taskComparisons(replay.outcome(), baseline.outcome());
    const titled = new Map(
      originals.map((each, at) => [
        each.runId,
        ['first', 'second', 'third', 'fourth', 'fifth'].map(
          (nth) => `Drain queue ${nth}`,
        )[at],
      ]),
    );

    expect(totalsOf(replay.outcome()).successRate).toBe(1);
    expect(replay.pairwiseReferenceId?.value).toBe(baselineId);
    expect(pairTallyOf(replay.outcome())).toEqual({
      wins: 1,
      losses: 1,
      ties: 3,
    });
    expect(
      Object.fromEntries(
        comparison.map((each) => [titled.get(each.original), each.pair]),
      ),
    ).toEqual({
      'Drain queue first': 'win',
      'Drain queue second': 'loss',
      'Drain queue third': 'tie',
      'Drain queue fourth': 'tie',
      'Drain queue fifth': 'tie',
    });

    for (const row of comparison) {
      const mine = replay.entries.find(
        (each) => each.original.value === row.original,
      );
      const theirs = baseline.entries.find(
        (each) => each.original.value === row.original,
      );

      expect(mine?.verdict).toMatchObject({
        reference: true,
        claimResults: [true, false],
        passThreshold: 0.5,
        claims: [...CLAIMS],
      });
      expect(mine?.verdict?.value).toBeCloseTo(2 / 3);
      expect(mine?.verdict?.passes).toBe(true);
      expect(mine?.verdict?.reasons.map((each) => each.claim)).toEqual([
        null,
        0,
        1,
      ]);
      expect(mine?.verdict?.reasons[0]?.hunks.length).toBeGreaterThan(0);
      expect(
        mine?.pairing?.verdict?.passes.map((each) => each.ownShownFirst).sort(),
      ).toEqual([false, true]);
      expect(theirs?.verdict).toMatchObject({
        reference: true,
        claimResults: [true, true],
      });
      expect(theirs?.verdict?.passes).toBe(true);
      expect(mine?.pairing?.verdict?.outcome).toBe(row.pair);
      expect(mine?.pairing?.otherRunId.value).toBe(theirs?.run?.value);
      expect(theirs?.pairing).toBeNull();
    }

    expect(requests.every((each) => each.claims.length === 2)).toBe(true);
    expect(pairRequests).toHaveLength(10);
    expect(
      pairRequests.every(
        (each) =>
          each.claims.length === 2 &&
          each.reference.source !== 'accepted-handover' &&
          each.reference.hunks.some((hunk) =>
            hunk.lines.includes('+drainInOrder()'),
          ),
      ),
    ).toBe(true);

    const runs = (
      await db
        .select({ runId: schema.replayEntry.runId })
        .from(schema.replayEntry)
        .where(eq(schema.replayEntry.replayId, id))
    ).flatMap((each) => (nonEmpty(each.runId) ? [each.runId] : []));
    expect(
      await db
        .select()
        .from(schema.sideBySideJudging)
        .where(inArray(schema.sideBySideJudging.runId, runs)),
    ).toHaveLength(5);

    await app.get(DeleteSideBySideJudgings).ofTeam(team.teamId);
    expect(
      await db
        .select()
        .from(schema.sideBySideJudging)
        .where(inArray(schema.sideBySideJudging.runId, runs)),
    ).toEqual([]);
  }, 180_000);
});
