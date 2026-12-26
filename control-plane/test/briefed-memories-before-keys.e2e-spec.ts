import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import { EventCodec } from '@platform/events/event-codec';
import { PayloadTypes } from '@platform/events/payload-types';
import { SHARED_KERNEL_PAYLOAD_TYPES } from '@platform/events/shared-kernel-payload-types';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import { firstOf } from '@shared-kernel/domain/item-at';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import {
  RUN_EVIDENCE,
  type RunEvidencePort,
} from '@work/application/ports/run-evidence.port';
import {
  STATION_RUNS,
  type StationRunsPort,
} from '@work/application/ports/station-runs.port';
import {
  WORK_RUN_LOOKUP,
  type WorkRunLookupPort,
} from '@work/application/ports/work-run-lookup.port';
import { DispatchBriefed } from '@work/domain/events/dispatch-briefed.event';
import { WORK_PAYLOAD_TYPES } from '@work/infrastructure/events/work-payload-types';
import { DrizzleDispatchRepository } from '@work/infrastructure/persistence/drizzle/repositories/dispatch.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { aDispatch } from './support/runs';
import * as schema from './support/schema';
import { type CreatedTeam, createTeam } from './support/team';

// What a run dispatched before #1344 stored: its briefed memories named by `handle`.
const STORED_BEFORE_KEYS = {
  briefed: [
    { id: randomUUID(), handle: 'M-3' },
    { id: randomUUID(), handle: 'M-19' },
  ],
  omitted: [{ id: randomUUID(), handle: 'M-23' }],
};

const KEYED = {
  briefed: STORED_BEFORE_KEYS.briefed.map(({ id, handle }) => ({
    id,
    key: handle,
  })),
  omitted: STORED_BEFORE_KEYS.omitted.map(({ id, handle }) => ({
    id,
    key: handle,
  })),
};

const MIGRATION = readFileSync(
  join(__dirname, '../drizzle/20261212140242_r11_briefed_memories_keyed.sql'),
  'utf8',
);

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;
const runId = RunId.of(randomUUID());
const eventId = randomUUID();

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `before-keys-${randomUUID().slice(0, 8)}`,
  );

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
  await db.insert(schema.dispatch).values({
    ...aDispatch({
      runId: runId.value,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      taskId: team.list.id.value,
      stationId: team.stationId.value,
    }),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- stores the shape the code no longer writes
    briefedMemories: STORED_BEFORE_KEYS as never,
  });
  await db.insert(schema.runJournalEntry).values({
    runId: runId.value,
    attempt: 1,
    seq: 1,
    type: 'agent.message',
    at: new Date(),
    message: 'Fixed the queue.',
  });
  await db.insert(schema.eventOutbox).values({
    id: eventId,
    kind: 'dispatch.briefed',
    payload: {
      kind: 'dispatch.briefed',
      $type: 'work.DispatchBriefed',
      runId: { kind: 'run', $type: 'shared-kernel.RunId', value: runId.value },
      driver: 'line',
      taskId: {
        kind: 'task',
        $type: 'shared-kernel.TaskId',
        value: team.list.id.value,
      },
      memories: { $type: 'work.BriefedMemories', ...STORED_BEFORE_KEYS },
      workspaceId: {
        kind: 'workspace',
        $type: 'shared-kernel.WorkspaceId',
        value: team.workspaceId.value,
      },
    },
  });

  // The migration ran when the payload was still a jsonb.
  await db.execute(
    sql`alter table ${schema.eventOutbox} alter column payload set data type jsonb`,
  );
  await db.execute(sql.raw(MIGRATION));
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('a run dispatched before briefed memories were named by key', () => {
  it('reads back as the dispatch it was, with its memories named by key', async () => {
    const dispatch = await app.get(DrizzleDispatchRepository).find(runId);

    expect(dispatch?.briefedMemories.value).toEqual(KEYED);
  });

  it('can be judged and calibrated against, from the evidence of its run', async () => {
    const evidenced = await app
      .get<RunEvidencePort>(RUN_EVIDENCE)
      .of(runId.value);

    expect(evidenced?.runId).toBe(runId.value);
  });

  it('answers what it ran with, for assist and history', async () => {
    await expect(
      app.get<StationRunsPort>(STATION_RUNS).harnessChoiceOf(runId.value),
    ).resolves.toBeNull();
  });

  it('tells memory upkeep and the web API what it was briefed with, by key', async () => {
    const looked = await app.get<WorkRunLookupPort>(WORK_RUN_LOOKUP).run(runId);

    expect(looked?.briefedWith).toEqual(KEYED);
  });

  it('keeps its briefed event, with its memories named by key', async () => {
    const stored = firstOf(
      await db
        .select({ payload: schema.eventOutbox.payload })
        .from(schema.eventOutbox)
        .where(eq(schema.eventOutbox.id, eventId)),
    );
    const types = new PayloadTypes();
    types.register('shared-kernel', SHARED_KERNEL_PAYLOAD_TYPES);
    types.register('work', WORK_PAYLOAD_TYPES);
    const decoded = new EventCodec(types).decode(stored?.payload);

    expect(decoded).toBeInstanceOf(DispatchBriefed);
    expect({
      briefed: decoded instanceof DispatchBriefed && decoded.memories.briefed,
      omitted: decoded instanceof DispatchBriefed && decoded.memories.omitted,
    }).toEqual(KEYED);
  });
});
