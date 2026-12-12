import { randomUUID } from 'node:crypto';

import { RecordRunMemories } from '@insights/application/services/record-run-memories.service';
import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import { RunAgentConfig } from '@insights/domain/value-objects/run-agent-config.vo';
import { RunEnd } from '@insights/domain/value-objects/run-end.vo';
import { RunLocation } from '@insights/domain/value-objects/run-location.vo';
import { DrizzleRunRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/run-record.repository';
import {
  STANDING_MEMORIES,
  type StandingMemoriesPort,
} from '@memory/application/ports/standing-memories.port';
import { RecordMemoryUses } from '@memory/application/services/record-memory-uses.service';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { MemoryUse } from '@memory/domain/value-objects/memory-use';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Answer, openApp, served, TEST_USER_HEADER } from './support/app';
import { eventually } from './support/eventually';
import { seedMemory, type StoredMemory } from './support/memories';
import * as schema from './support/schema';
import { createTeam } from './support/team';

const HOUR = 60 * 60_000;

const ago = (hours: number) => new Date(Date.now() - hours * HOUR);

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

const remembered = (name: string): Promise<StoredMemory> =>
  seedMemory(db, {
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    name,
    body: `Memory ${name}`,
    stoodFrom: ago(48),
  });

const forgotten = async (memory: StoredMemory, reason: string) => {
  await db
    .update(schema.memoryRevision)
    .set({ stoodUntil: ago(5) })
    .where(eq(schema.memoryRevision.id, memory.revisionId));
  await db.insert(schema.memoryRetirement).values({
    id: randomUUID(),
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    setId: memory.setId,
    name: memory.key,
    key: memory.key,
    revisionId: memory.revisionId,
    reason,
    proposedAt: ago(6),
    state: 'merged',
    repository: 'acme/handbook',
    path: 'memory',
    settledAt: ago(5),
  });
};

const ran = async (runId: string) => {
  const ended = RunRecord.empty(RunId.of(runId), team.workspaceId).recordEnd(
    RunEnd.of({
      location: RunLocation.of({
        teamId: team.teamId,
        lineId: LineId.of(team.line.id.value),
        stationId: StationId.of(team.stationId.value),
        taskId: team.list.id,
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
      queuedAt: ago(3),
      startedAt: null,
      endedAt: ago(2),
      ending: 'completed',
      failure: null,
      runNumber: 1,
      queuedMs: 0,
      runningMs: 0,
    }),
  );

  await app
    .get(DrizzleRunRecordRepository)
    .add(
      runId.endsWith('x')
        ? ended.recordAction(
            PersonAction.of('accepted', ago(1), UserId.of('user_actor')),
          )
        : ended,
    );
};

const standingOf = (memory: StoredMemory): Promise<readonly StandingMemory[]> =>
  app
    .get<StandingMemoriesPort>(STANDING_MEMORIES)
    .withRevisions([MemoryRevisionId.of(memory.revisionId)]);

const used = async (runId: string, via: MemoryUse, memory: StoredMemory) =>
  app.get(RecordMemoryUses).recorded(
    {
      id: RunId.of(runId),
      workspaceId: team.workspaceId,
      taskId: team.list.id,
    },
    via,
    await standingOf(memory),
  );

let activeId: string;

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `memory-${randomUUID().slice(0, 8)}`,
  );

  const active = await remembered('active');
  activeId = active.revisionId;
  const wrong = await remembered('wrong');
  await forgotten(wrong, 'We stopped doing this');

  const [x, y, z] = [
    `${randomUUID()}x`,
    `${randomUUID()}y`,
    `${randomUUID()}z`,
  ];
  for (const runId of [x, y, z]) {
    await ran(runId);
  }
  await used(x, 'briefed', active);
  await used(x, 'recalled', active);
  await used(y, 'briefed', wrong);
  await used(y, 'read', active);
  await app.get(RecordRunMemories).used({
    runId: y,
    workspaceId: team.workspaceId.value,
    taskId: team.list.id.value,
    via: 'cut',
    memories: [active.revisionId],
  });
  await app.get(RecordMemoryUses).recorded(
    {
      id: RunId.of(`${randomUUID()}-elsewhere`),
      workspaceId: team.workspaceId,
      taskId: TaskId.of(randomUUID()),
    },
    'recalled',
    await standingOf(wrong),
  );
  await eventually(async () => {
    await app.get(EventDelivery).drain(2_000);
    const facts = await db
      .select({ memories: schema.runFact.memories })
      .from(schema.runFact)
      .where(inArray(schema.runFact.runId, [x, y]));

    return (
      facts.filter((each) => each.memories.briefed.length > 0).length === 2 &&
      facts.some((each) => each.memories.recalled.length > 0) &&
      facts.some((each) => each.memories.read.length > 0)
    );
  });
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('the team’s memory on Insights (e2e)', () => {
  it('counts standing memories, their use by the period’s runs only, the ones forgotten, and runs with memories against runs without', async () => {
    const answer = (await served(app)
      .get(`/api/teams/${team.teamId.value}/insights/memory?period=7d`)
      .set(TEST_USER_HEADER, team.owner.value)) as Answer<{
      readonly forgotten: unknown;
      readonly cutThenRead: unknown;
      readonly withMemories: unknown;
      readonly withoutMemories: unknown;
    }>;

    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({
      standingCount: 1,
      memoriesBriefed: 2,
      memoriesRead: 1,
      memoriesRecalled: 1,
      memoriesDelivered: 0,
      memoriesCutThenRead: 1,
      runsBriefed: 2,
      runsRead: 1,
      runsRecalled: 1,
      runsDelivered: 0,
      runsCutThenRead: 1,
    });
    expect(answer.body.cutThenRead).toEqual([
      expect.objectContaining({
        revisionId: activeId,
        key: 'active',
        runs: 1,
      }),
    ]);
    expect(answer.body.forgotten).toEqual([
      expect.objectContaining({
        key: 'wrong',
        reason: 'We stopped doing this',
      }),
    ]);
    expect(answer.body.withMemories).toMatchObject({
      runs: 2,
      resolutions: { accepted: 1 },
    });
    expect(answer.body.withoutMemories).toMatchObject({
      runs: 1,
      resolutions: { accepted: 0 },
    });
  });
});
