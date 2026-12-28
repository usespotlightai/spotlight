import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  CHANGE_JUDGE_SESSIONS,
  type ChangeJudgeSessionsPort,
} from '@replays/application/ports/change-judge-sessions.port';
import {
  REPLAYED_CANDIDATES_READER,
  type ReplayedCandidatesReaderPort,
} from '@replays/application/ports/replayed-candidates-reader.port';
import { SIDE_BY_SIDE_JUDGE_SESSIONS } from '@replays/application/ports/side-by-side-judge-sessions.port';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { DispatchReplayRuns } from '@replays/application/services/dispatch-replay-runs.service';
import { WorkChangeJudgings } from '@replays/application/services/work-change-judgings.service';
import { servingBaselineOf } from '@replays/domain/services/baseline';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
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
import { and, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { acceptedByAPerson, journaledChange } from './support/accepted-runs';
import { openApp, served, TEST_USER_HEADER } from './support/app';
import { type SearchPolicyTerms, searchStarted } from './support/auto-searches';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { eventually } from './support/eventually';
import { posted, said, spent } from './support/harness-events';
import { scoredVerdict, tiedPairJudge } from './support/judges';
import { keptSet } from './support/kept-sets';
import { writtenStation } from './support/replays';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { searchReadOf } from './support/search-read';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const HOST = `host-replay-insights-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'f'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const DELIVERY = randomUUID();
const BUILD = randomUUID();
const POLISH = randomUUID();
const SHIP = randomUUID();
const COMMIT = '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a';
const CLAIMS = [
  'It drains the queue in order.',
  'It keeps the oldest job first.',
  'It survives a restart.',
  'It tests the order.',
];
const SCORED = /score\((\d)\)/;
const WITHIN = 60_000;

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

const judge: ChangeJudgeSessionsPort = {
  withdraw: async () => true,
  roundOf: () => null,
  judge: async (request) => {
    const scoredStep = request.steps.find((each) => SCORED.test(each.text));
    const value = Number(SCORED.exec(scoredStep?.text ?? '')?.[1] ?? 1);

    return {
      status: 'judged' as const,
      model: 'stub/judge',
      guidance: null,
      verdict: scoredVerdict(
        value,
        CLAIMS,
        `It drains the queue as a ${value}.`,
        {
          steps: scoredStep ? [scoredStep.index] : [],
          hunks: [],
        },
      ),
    };
  },
};

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

const http = () => served(app);

const owner = () => ({
  get: (path: string) =>
    http().get(path).set(TEST_USER_HEADER, team.owner.value),
  post: (path: string, body?: object) =>
    http()
      .post(path)
      .set(TEST_USER_HEADER, team.owner.value)
      .send(body ?? {}),
});

const bearing = (token: string) => ({
  get: (path: string) =>
    http().get(path).set('Authorization', `Bearer ${token}`),
  post: (path: string, body?: object) =>
    http()
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send(body ?? {}),
});

const teamPath = () => `/api/teams/${team.teamId.value}`;
interface Original {
  readonly taskId: string;
  readonly runId: string;
}

const anOriginal = async (stationId = BUILD): Promise<Original> => {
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
      stationId,
      taskId,
      runId,
    },
    at,
  );

  return { taskId, runId };
};

const createSet = (
  originals: readonly Original[],
  stationId = BUILD,
): Promise<string> =>
  keptSet(
    app,
    { workspaceId: team.workspaceId.value, stationId },
    originals.map((each) => each.runId),
  );

const startSearch = (
  terms: SearchPolicyTerms,
  stationId = BUILD,
): Promise<{ id: string; seedReplayId: string }> =>
  searchStarted({ app, db, lineId: DELIVERY, stationId }, terms);

const searchOf = (id: string) => searchReadOf(app, id);

const searchRow = async (id: string) => {
  const row = firstOf(
    await db
      .select()
      .from(schema.replaySearch)
      .where(eq(schema.replaySearch.id, id)),
  );

  return row;
};

const searchState = async (id: string) => (await searchRow(id))?.state;

const replayRow = async (id: string) => {
  const row = firstOf(
    await db.select().from(schema.replay).where(eq(schema.replay.id, id)),
  );

  return row;
};

const searchRunsOf = (searchId: string) =>
  db
    .select()
    .from(schema.run)
    .where(
      and(
        eq(schema.run.requesterOwner, 'replays'),
        eq(schema.run.requesterKind, 'search'),
        eq(schema.run.requesterId, searchId),
      ),
    );

const queuedReplayRuns = async () =>
  db
    .select({ id: schema.run.id })
    .from(schema.run)
    .where(
      and(
        eq(schema.run.workspaceId, team.workspaceId.value),
        eq(schema.run.state, 'queued'),
        eq(schema.run.requesterOwner, 'replays'),
        eq(schema.run.requesterKind, 'replay'),
      ),
    );

interface Claimed {
  readonly token: string;
  readonly runId: string;
}

const claimed = async (): Promise<Claimed | null> => {
  const answer = await http()
    .post('/api/hosts/claim')
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({ host: HOST, image: IMAGE });

  if (answer.status === 204) {
    return null;
  }

  expect(answer.status).toBe(200);

  const assignment = bodyOf<{
    token: string;
    work: { run: { id: string } };
  }>(answer);

  return { token: assignment.token, runId: assignment.work.run.id };
};

const judged = async () => {
  await app.get(WorkChangeJudgings).processDue();
  await app.get(WorkChangeJudgings).idle();
};

const finished = async (
  { token, runId }: Claimed,
  score: number,
  cost: number,
) => {
  await bearing(token)
    .post(`/api/runs/${runId}/events`, {
      events: posted(said(`Drained it: score(${score}).`), spent(cost)),
    })
    .expect(204);
  await bearing(token)
    .post(`/api/runs/${runId}/completion`, {
      exitCode: 0,
      outcome: 'ended',
      handover: { next: 'ship', note: 'Drained.' },
      sessionId: 'session_1',
    })
    .expect(204);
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

type Plan = (replayId: string) => { score: number; cost: number };

const REPLAY_STARTS = [
  'replays.start-planned-search-replays',
  'replays.start-replay-of-started-check',
];

const replaysStarted = async (): Promise<boolean> =>
  (
    await db
      .select({ deliveredAt: schema.eventDelivery.deliveredAt })
      .from(schema.eventDelivery)
      .where(inArray(schema.eventDelivery.subscriber, REPLAY_STARTS))
  ).every((each) => each.deliveredAt !== null);

const unsettledReplayEntries = async () =>
  db
    .select({ runId: schema.replayEntry.runId })
    .from(schema.replayEntry)
    .innerJoin(schema.replay, eq(schema.replay.id, schema.replayEntry.replayId))
    .where(
      and(
        eq(schema.replay.workspaceId, team.workspaceId.value),
        inArray(schema.replay.state, ['queued', 'running']),
        or(
          eq(schema.replayEntry.waiting, true),
          and(
            isNotNull(schema.replayEntry.runId),
            isNull(schema.replayEntry.succeeded),
            eq(schema.replayEntry.notRun, false),
          ),
        ),
      ),
    );

const SETTLE_PAUSE_MS = 200;

interface ClaimedSearchRun {
  readonly searchId: string;
  readonly iteration: string | null;
  readonly claimed: Claimed;
}

const claimedSearchRuns: ClaimedSearchRun[] = [];

const searchRunOf = async (
  claimed: Claimed,
): Promise<ClaimedSearchRun | null> => {
  const row = firstOf(
    await db
      .select({
        kind: schema.run.requesterKind,
        id: schema.run.requesterId,
        token: schema.run.requesterToken,
      })
      .from(schema.run)
      .where(eq(schema.run.id, claimed.runId)),
  );

  return row?.kind === 'search'
    ? { searchId: row.id, iteration: row.token, claimed }
    : null;
};

const drained = async (plan: Plan): Promise<void> => {
  await eventually(replaysStarted, WITHIN);

  for (let turn = 0; turn < 200; turn += 1) {
    await app.get(DispatchReplayRuns).processDue();

    if ((await queuedReplayRuns()).length === 0) {
      await judged();

      if ((await unsettledReplayEntries()).length === 0) {
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, SETTLE_PAUSE_MS));
      continue;
    }

    const assignment = await claimed();

    if (!assignment) {
      continue;
    }

    const entry = await entryOf(assignment.runId);

    if (!entry) {
      const searchRun = await searchRunOf(assignment);

      if (!searchRun) {
        throw new Error(`claimed ${assignment.runId}, which is no replay run`);
      }

      claimedSearchRuns.push(searchRun);
      continue;
    }

    const { score, cost } = plan(entry.replayId);

    await finished(assignment, score, cost);
    await judged();
  }

  throw new Error('the replay runs never drained');
};

const replayEnded = (replayId: string) =>
  eventually(async () => {
    await judged();
    const state = (await replayRow(replayId))?.state;

    return state !== 'queued' && state !== 'running' ? state : null;
  }, WITHIN);

const leasedSearchRun = async (
  searchId: string,
  iteration: number,
): Promise<Claimed> => {
  const taken = claimedSearchRuns.findIndex(
    (each) =>
      each.searchId === searchId && each.iteration === String(iteration),
  );

  if (taken !== -1) {
    return present(claimedSearchRuns.splice(taken, 1)[0]).claimed;
  }

  await eventually(async () => {
    await app.get(AdvanceSearches).processDue();
    const runs = await searchRunsOf(searchId);

    return runs.some(
      (each) =>
        each.state === 'queued' && each.requesterToken === String(iteration),
    );
  }, WITHIN);

  const assignment = await claimed();
  const [row] = await db
    .select()
    .from(schema.run)
    .where(eq(schema.run.id, assignment?.runId ?? ''));

  expect(row).toMatchObject({
    requesterKind: 'search',
    requesterId: searchId,
  });

  return present(assignment);
};

const endedSearchRun = async ({ token, runId }: Claimed, failed = false) => {
  await bearing(token)
    .post(`/api/runs/${runId}/events`, {
      events: posted(spent(0.05)),
    })
    .expect(204);
  await bearing(token)
    .post(`/api/runs/${runId}/completion`, {
      exitCode: failed ? 1 : 0,
      outcome: failed ? 'failed' : 'ended',
      handover: failed ? undefined : { next: 'review', note: 'Proposed.' },
      sessionId: 'session_1',
    })
    .expect(204);
};

const liveBlock = () => writtenStation(app, DELIVERY, 'build');

const proposing = (assignment: Claimed, body: object) =>
  bearing(assignment.token).post(
    `/api/runs/${assignment.runId}/search-candidates`,
    body,
  );

const tokenWith = async (scopes: readonly string[]): Promise<string> => {
  const issued = await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/tokens`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({
      name: `replayed-${scopes.join('-')}-${randomUUID().slice(0, 8)}`,
      scopes,
    });

  expect(issued.status).toBe(201);

  return issued.headers['spotlight-workspace-token'];
};

let fiveTasks: Original[];

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(WORKING_COPY_ARCHIVE_STORE)
      .useValue(archiveStore)
      .overrideProvider(ATTACHMENT_STORE)
      .useValue(attachmentStore)
      .overrideProvider(CHANGE_JUDGE_SESSIONS)
      .useValue(judge)
      .overrideProvider(SIDE_BY_SIDE_JUDGE_SESSIONS)
      .useValue(tiedPairJudge),
  );
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `replay-insights-${randomUUID().slice(0, 8)}`,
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
  });
  const judged = {
    claims: CLAIMS,
    passThreshold: 1,
  };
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
      judge: judged,
    },
    {
      id: POLISH,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'polish',
      name: 'Polish',
      position: 2,
      kind: 'work',
      harness: 'claude-code',
      agentPrompt: 'Polish it.',
      judge: judged,
    },
    {
      id: SHIP,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'ship',
      name: 'Ship',
      position: 3,
      kind: 'work',
      harness: 'claude-code',
    },
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'completed',
      name: 'Completed',
      position: 4,
      kind: 'completed',
    },
  ]);
  await db.insert(schema.stationRoute).values([
    { stationId: BUILD, toStationId: SHIP },
    { stationId: POLISH, toStationId: SHIP },
  ]);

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
      name: 'search-box',
      release: '0.1.0',
      containerRuntime: 'docker',
      capacity: 64,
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

  fiveTasks = [];
  for (let each = 0; each < 5; each += 1) {
    fiveTasks.push(await anOriginal());
  }
}, 120_000);

afterAll(async () => {
  await app.close();
});

const replayedPath = (period?: string) =>
  `${teamPath()}/replayed-candidates${nonEmpty(period) ? `?period=${period}` : ''}`;

interface Replayed {
  period: { name: string; from: string; to: string };
  truncated: boolean;
  stations: {
    lineId: string;
    stationId: string;
    sets: {
      setId: string;
      baseline: { replayId: string } | null;
      candidates: {
        candidateId: string;
        name: string;
        replayId: string;
        tasks: number;
        regressions: number | null;
        compared: number;
        successRate: number | null;
        scored: number;
        costPerRun: number | null;
        onFrontier: boolean | null;
        heldOut: { replayId: string; score: number | null } | null;
        runs: number;
        successRateOnCompared: number | null;
        search: {
          searchId: string;
          seed: {
            successRate: number | null;
            costPerRun: number | null;
            scored: number;
          };
        } | null;
      }[];
    }[];
  }[];
}

describe('replayed candidates beside live runs', () => {
  it('shows a searched candidate with the scores its search gave it, beside the baseline of its set', async () => {
    const setId = await createSet(fiveTasks);
    const { id, seedReplayId } = await startSearch({
      iterations: 1,
      ceiling: 20,
    });

    await eventually(async () => {
      await drained(() => ({ score: 3, cost: 0.1 }));
      return (await replayRow(seedReplayId))?.state === 'finished';
    }, WITHIN);

    const agent = await leasedSearchRun(id, 1);
    const block = await liveBlock();
    const proposed = bodyOf<{ candidateId: string; replayId: string }>(
      await proposing(agent, {
        name: 'in-order',
        hypothesis: 'Draining in order stops the stall.',
        station: { ...block, prompt: 'Build it, draining in order.' },
      }).expect(201),
    );

    await endedSearchRun(agent);
    await drained(() => ({ score: 5, cost: 0.1 }));
    expect(await replayEnded(proposed.replayId)).toBe('finished');
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      return (await searchRow(id))?.heldOut.length === 1;
    }, WITHIN);
    await drained(() => ({ score: 5, cost: 0.1 }));
    await eventually(async () => {
      await judged();
      return (await searchState(id)) === 'finished';
    }, WITHIN);

    const replayed = bodyOf<Replayed>(
      await owner().get(replayedPath()).expect(200),
    );
    const searched = await searchOf(id);
    const candidate = searched.candidates.find(
      (each) => each.candidateId === proposed.candidateId,
    );
    const station = firstOf(replayed.stations);
    const set = firstOf(station?.sets ?? []);
    const shown = set?.candidates.find(
      (each) => each.candidateId === proposed.candidateId,
    );

    expect(replayed.period.name).toBe('30d');
    expect(replayed.truncated).toBe(false);
    expect(station).toMatchObject({ lineId: DELIVERY, stationId: BUILD });
    expect(set?.setId).toBe(setId);
    expect(set?.candidates).toHaveLength(1);
    expect(shown).toMatchObject({
      name: 'in-order',
      replayId: candidate?.replayId,
      successRate: candidate?.searchScore,
      scored: candidate?.searchScored,
      costPerRun: candidate?.costPerRun,
      onFrontier: candidate?.onFrontier,
      heldOut: {
        replayId: candidate?.heldOutReplayId,
        score: candidate?.heldOutScore,
      },
      search: {
        searchId: id,
        seed: {
          successRate: searched.seed.searchScore,
          costPerRun: searched.seed.costPerRun,
          scored: searched.seed.searchScored,
        },
      },
    });

    expect(set?.baseline?.replayId).toBe(seedReplayId);
  }, 120_000);

  it('reads each set’s current baseline as the baseline rule picks it, past newer stopped ones', async () => {
    const replays = app.get(DrizzleReplayRepository);
    const reader = app.get<ReplayedCandidatesReaderPort>(
      REPLAYED_CANDIDATES_READER,
    );
    const sets = await db
      .selectDistinct({ setId: schema.replay.setId })
      .from(schema.replay)
      .where(eq(schema.replay.teamId, team.teamId.value));
    const setIds = sets.map((each) => ReplaySetId.of(each.setId));

    for (const each of await reader.servingBaselinesOfSets(setIds)) {
      const [row] = await db
        .select()
        .from(schema.replay)
        .where(eq(schema.replay.id, each.id.value));

      const [outcome] = await db
        .select()
        .from(schema.replayOutcome)
        .where(eq(schema.replayOutcome.replayId, each.id.value));
      const stoppedId = randomUUID();
      const startedAt = new Date(Date.now() + 60_000);
      const entries = await db
        .select()
        .from(schema.replayEntry)
        .where(eq(schema.replayEntry.replayId, each.id.value));

      await db.insert(schema.replay).values({
        ...(row as typeof schema.replay.$inferInsert),
        id: stoppedId,
        state: 'stopped',
        takesPairings: false,
        startedAt,
        stoppedAt: startedAt,
        stoppedBecause: 'superseded',
        version: 0,
      });
      await db.insert(schema.replayOutcome).values({
        ...(outcome as typeof schema.replayOutcome.$inferInsert),
        replayId: stoppedId,
        state: 'stopped',
        servesAsBaseline: false,
        healthSampleGroup: null,
        startedAt,
      });
      await db.insert(schema.replayEntry).values(
        entries.map((entry) => ({
          ...entry,
          replayId: stoppedId,
          runId: entry.runId === null ? null : randomUUID(),
        })),
      );
    }

    const read = await reader.servingBaselinesOfSets(setIds);

    for (const setId of setIds) {
      expect(
        servingBaselineOf(read.filter((each) => each.setId.equals(setId)))?.id
          .value,
      ).toBe(servingBaselineOf(await replays.ofSet(setId))?.id.value);
    }
  });

  it('looks back over the same UTC days as the team’s insights', async () => {
    for (const period of ['7d', '30d', '90d']) {
      const replayed = bodyOf<Replayed>(
        await owner().get(replayedPath(period)).expect(200),
      );
      const insights = bodyOf<{ period: { from: string; to: string } }>(
        await owner()
          .get(`${teamPath()}/insights/changes?period=${period}`)
          .expect(200),
      );

      expect(replayed.period).toEqual({
        name: period,
        from: insights.period.from,
        to: insights.period.to,
      });
    }
  });

  it('answers a team member and a read token, and no one off the team', async () => {
    const member = randomUUID();
    await db.insert(schema.user).values({
      id: member,
      name: 'Mo',
      email: `${member}@example.com`,
    });
    await db.insert(schema.workspaceMember).values({
      workspaceId: team.workspaceId.value,
      userId: member,
      role: 'member',
    });
    await db.insert(schema.teamMember).values({
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      userId: member,
    });
    const others = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `replay-others-${randomUUID().slice(0, 8)}`,
    );

    await http().get(replayedPath()).set(TEST_USER_HEADER, member).expect(200);
    await bearing(await tokenWith(['read']))
      .get(replayedPath('7d'))
      .expect(200);
    await http()
      .get(replayedPath())
      .set(TEST_USER_HEADER, others.owner.value)
      .expect(404);
    await owner().get(replayedPath('14d')).expect(422);
  });
});
