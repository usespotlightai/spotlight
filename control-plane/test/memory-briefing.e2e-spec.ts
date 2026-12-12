import { randomUUID } from 'node:crypto';

import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import {
  MEMORY_PROPOSAL_SETS,
  type MemoryProposalSetRepository,
} from '@memory/domain/repositories/memory-proposal-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import { firstOf } from '@shared-kernel/domain/item-at';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import {
  type BriefingContext,
  TEAM_MEMORIES,
  type TeamMemoriesPort,
} from '@work/application/ports/team-memories.port';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import { BriefedMemories } from '@work/domain/value-objects/briefed-memories.vo';
import { DispatchOrder } from '@work/domain/value-objects/dispatch-order.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { DrizzleDispatchRepository } from '@work/infrastructure/persistence/drizzle/repositories/dispatch.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import {
  type SeededMemory,
  seedMemory,
  type StoredMemory,
} from './support/memories';
import { aDispatch } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

interface Listed {
  readonly revisionId: string;
  readonly key: string;
  readonly runs: number;
}

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
const DELIVERY = randomUUID();
const DOCS = randomUUID();
const BUILD = randomUUID();
const API = Repository.of('acme/api');

const lineWith = async (id: string, key: string, work: string) => {
  await db.insert(schema.line).values({
    id,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key,
    name: key,
  });
  await insertStations(db, [
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: id,
      key: 'backlog',
      name: 'Backlog',
      position: 0,
      kind: 'backlog',
    },
    {
      id: work,
      workspaceId: team.workspaceId.value,
      lineId: id,
      key: 'work',
      name: 'Work',
      position: 1,
      kind: 'work',
    },
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: id,
      key: 'completed',
      name: 'Completed',
      position: 2,
      kind: 'completed',
    },
  ]);
  await db
    .insert(schema.lineRepository)
    .values({ lineId: id, repository: 'acme/api' });
};

const writing = (
  memory: Omit<SeededMemory, 'workspaceId' | 'teamId'>,
): Promise<StoredMemory> =>
  seedMemory(db, {
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    ...memory,
  });

const briefingContext = (
  over: Partial<BriefingContext> = {},
): BriefingContext => ({
  teamId: TeamId.of(team.teamId.value),
  lineId: DELIVERY,
  stationId: BUILD,
  repositories: [API],
  about: '',
  touched: async () => [{ repository: API, path: 'src/uploads/retry.ts' }],
  ...over,
});

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `briefing-${randomUUID().slice(0, 8)}`,
  );
  await lineWith(DELIVERY, 'delivery', BUILD);
  await lineWith(DOCS, 'docs', randomUUID());
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('briefing runs with what the team remembers', () => {
  let teamWide: StoredMemory;
  let lineOnly: StoredMemory;
  let otherLine: StoredMemory;
  let byPath: StoredMemory;
  let retired: StoredMemory;

  beforeAll(async () => {
    teamWide = await writing({
      name: 'branch-names',
      body: 'Name branches after the ticket.',
    });
    lineOnly = await writing({
      name: 'squash',
      body: 'Delivery squashes its merges.',
      line: { key: 'delivery', id: DELIVERY },
    });
    otherLine = await writing({
      name: 'british',
      body: 'Docs are written in British English.',
      line: { key: 'docs', id: DOCS },
    });
    byPath = await writing({
      name: 'upload-retries',
      body: 'Uploads retry in the request, not from a queue.',
      repository: 'acme/api',
      paths: ['src/uploads'],
    });
    retired = await writing({ name: 'fridays', body: 'Deploy on Fridays.' });
    await db
      .update(schema.memoryRevision)
      .set({ stoodUntil: new Date() })
      .where(eq(schema.memoryRevision.id, retired.revisionId));
  });

  const briefed = () => app.get<TeamMemoriesPort>(TEAM_MEMORIES);

  it('gives a run what applies to its place, the most specific first, each by its revision and key', async () => {
    const { briefed: memories } =
      await briefed().forBriefing(briefingContext());

    expect(memories.map((each) => each.id)).toEqual([
      byPath.revisionId,
      lineOnly.revisionId,
      teamWide.revisionId,
    ]);
    expect(memories.map((each) => each.key)).toEqual([
      'upload-retries',
      'delivery/squash',
      'branch-names',
    ]);
  });

  it('never gives a line’s memory to another line, nor one that no longer stands to anyone', async () => {
    const { briefed: memories } = await briefed().forBriefing(
      briefingContext({ lineId: DOCS, stationId: null }),
    );
    const ids = memories.map((each) => each.id);

    expect(ids).toContain(otherLine.revisionId);
    expect(ids).not.toContain(lineOnly.revisionId);
    expect(ids).not.toContain(retired.revisionId);
  });

  it('gives a path-scoped memory only once the task has touched its paths', async () => {
    const { briefed: memories } = await briefed().forBriefing(
      briefingContext({ touched: async () => [] }),
    );

    expect(memories.map((each) => each.id)).not.toContain(byPath.revisionId);
  });

  it('reads back what a run was briefed with, in the order of the briefing, apart from what the cap omitted, and counts the run as using them', async () => {
    const runId = RunId.of(randomUUID());
    await app.get(DrizzleRunRepository).add(
      Run.enqueue({
        id: runId,
        workspaceId: team.workspaceId,
        harness: HarnessId.of('codex'),
        ...orderedFor.holdingTurn(
          team.list.id.value,
          0,
          team.teamId,
          'work',
          'task',
        ),
        spec: RunSpec.of({
          checkouts: [],
          command: { executable: 'codex-acp', args: [] },
          briefing: 'Fix the queue.',
          handover: { options: [], noteLimit: 0 },
          resume: {},
        }),
      }),
    );
    await app.get(DrizzleDispatchRepository).add(
      Dispatch.ordered({
        id: runId,
        workspaceId: team.workspaceId,
        teamId: team.teamId,
        subject: {
          kind: 'task',
          taskId: team.list.id,
          revision: TaskRevision.of(0),
          stationId: team.stationId,
          driver: 'line',
        },
        configuredAs: null,
        briefedMemories: BriefedMemories.of({
          briefed: [
            { id: byPath.revisionId, key: byPath.key },
            { id: teamWide.revisionId, key: teamWide.key },
          ],
          omitted: [{ id: lineOnly.revisionId, key: lineOnly.key }],
        }),
        order: DispatchOrder.of({
          kind: 'run',
          runId,
          snapshot: { runId: runId.value },
        }),
        now: new Date(),
      }).enqueuedAsRun(),
    );

    const read = await served(app)
      .get(`/api/teams/${team.teamId.value}/runs/${runId.value}/memories`)
      .set(TEST_USER_HEADER, team.owner.value);

    expect(read.status).toBe(200);
    expect(
      bodyOf<{ briefed: Listed[] }>(read).briefed.map((each) => each.key),
    ).toEqual([byPath.key, teamWide.key]);
    expect(
      bodyOf<{ omitted: Listed[] }>(read).omitted.map((each) => each.key),
    ).toEqual([lineOnly.key]);

    const counted = await eventually(async () => {
      const listed = bodyOf<Listed[]>(
        await served(app)
          .get(`/api/teams/${team.teamId.value}/memories`)
          .set(TEST_USER_HEADER, team.owner.value),
      );
      const runsOf = (id: string) =>
        listed.find((each) => each.revisionId === id)?.runs ?? 0;

      return runsOf(byPath.revisionId) >= 1 && runsOf;
    });
    expect(counted(byPath.revisionId)).toBe(1);
    expect(counted(lineOnly.revisionId)).toBe(0);

    const stored = await eventually(async () => {
      const record = firstOf(
        await db
          .select({ memories: schema.runRecord.memories })
          .from(schema.runRecord)
          .where(eq(schema.runRecord.runId, runId.value)),
      );

      return record !== undefined && record.memories.briefed.length > 0
        ? record.memories
        : null;
    });
    expect(stored).toMatchObject({
      briefed: [byPath.revisionId, teamWide.revisionId].sort(),
      recalled: [],
    });
  });

  it('never briefs a memory still waiting on a person', async () => {
    const runId = RunId.of(randomUUID());
    await app.get<MemoryProposalSetRepository>(MEMORY_PROPOSAL_SETS).add(
      MemoryProposalSet.create({
        id: MemoryProposalSetId.of(randomUUID()),
        taskId: team.list.id,
        workspaceId: team.workspaceId,
      }).remember(
        MemoryProposal.remembering({
          id: MemoryProposalId.of(randomUUID()),
          body: MemoryBody.of('Still waiting on a person.'),
          scope: MemoryScope.of({ teamId: TeamId.of(team.teamId.value) }),
          provenance: MemoryProvenance.of({
            taskId: team.list.id,
            runId,
            steps: [1],
            notes: [],
          }),
          recordedAt: new Date(),
        }),
      ),
    );

    const { briefed: memories } =
      await briefed().forBriefing(briefingContext());

    expect(memories.map((each) => each.body)).not.toContain(
      'Still waiting on a person.',
    );
  });

  it('shows a run’s briefed memories to nobody outside its workspace, nor under another team', async () => {
    const runId = RunId.of(randomUUID());
    await app.get(DrizzleRunRepository).add(
      Run.enqueue({
        id: runId,
        workspaceId: team.workspaceId,
        harness: HarnessId.of('claude-code'),
        ...orderedFor.holdingTurn(
          team.list.id.value,
          0,
          team.teamId,
          'work',
          'task',
        ),
        spec: RunSpec.of({
          checkouts: [],
          command: { executable: 'claude-agent-acp', args: [] },
          briefing: 'Fix the queue.',
          handover: { options: [], noteLimit: 0 },
          resume: {},
        }),
      }),
    );
    await db.insert(schema.dispatch).values(
      aDispatch({
        runId: runId.value,
        workspaceId: team.workspaceId.value,
        teamId: team.teamId.value,
        taskId: team.list.id.value,
        stationId: team.stationId.value,
        briefedMemories: {
          briefed: [{ id: teamWide.revisionId, key: teamWide.key }],
          omitted: [],
        },
      }),
    );
    const stranger = randomUUID();
    await db.insert(schema.user).values({
      id: stranger,
      name: 'Cy',
      email: `${stranger}@example.com`,
    });
    const otherTeam = randomUUID();
    await db.insert(schema.team).values({
      id: otherTeam,
      workspaceId: team.workspaceId.value,
      key: `other-${otherTeam.slice(0, 6)}`,
      name: 'Other',
      origin: 'configuration',
    });
    await db.insert(schema.teamMember).values({
      workspaceId: team.workspaceId.value,
      teamId: otherTeam,
      userId: team.owner.value,
    });

    const byStranger = await served(app)
      .get(`/api/teams/${team.teamId.value}/runs/${runId.value}/memories`)
      .set(TEST_USER_HEADER, stranger);
    const underOtherTeam = await served(app)
      .get(`/api/teams/${otherTeam}/runs/${runId.value}/memories`)
      .set(TEST_USER_HEADER, team.owner.value);

    expect(byStranger.status).toBe(404);
    expect(underOtherTeam.status).toBe(404);
  });

  it('briefs a memory about paths the task has not touched yet when the task is about the same thing', async () => {
    const { briefed: memories } = await briefed().forBriefing(
      briefingContext({
        touched: async () => [],
        about: 'Uploads retry in the request and fail',
      }),
    );

    expect(memories[0]?.id).toBe(byPath.revisionId);
  });

  it('keeps what the cap omitted apart from what it briefs', async () => {
    for (let at = 0; at < 13; at += 1) {
      await writing({
        name: `number-${at}`,
        body: `Team-wide memory number ${at}.`,
      });
    }

    const chosen = await briefed().forBriefing(briefingContext());

    expect(chosen.briefed).toHaveLength(8);
    expect(chosen.omitted.length).toBeGreaterThan(0);
    expect(
      chosen.omitted.filter((each) =>
        chosen.briefed.some((one) => one.id === each.id),
      ),
    ).toEqual([]);
  });
});
