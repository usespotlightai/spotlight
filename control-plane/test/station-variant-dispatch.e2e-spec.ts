import { createHash, randomUUID } from 'node:crypto';

import {
  STATION_VARIANTS,
  type StationVariantsPort,
} from '@lines/application/ports/station-variants.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TaskRunAssigned } from '@work/domain/events/task-run-assigned.event';
import { armOf } from '@work/domain/value-objects/dispatch-variant';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import * as schema from './support/schema';
import {
  app,
  BUILD,
  db,
  DELIVERY,
  delivered,
  liveBlock,
  openSearchFlow,
  team,
} from './support/search-flow';

openSearchFlow();

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

const variants = () => app.get<StationVariantsPort>(STATION_VARIANTS);

const opened = async (id: string, share: number) => {
  const block = await liveBlock();

  return variants().open({
    id,
    workspaceId: team.workspaceId,
    lineId: LineId.of(DELIVERY),
    stationId: StationId.of(BUILD),
    block: { ...block, prompt: 'Build it, and test the order first.' },
    share,
    endsAt: new Date(Date.now() + 24 * 60 * 60_000),
  });
};

const dispatched = async () => {
  const taskId = randomUUID();
  const runId = randomUUID();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/variant-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: BUILD,
    title: `Drain queue ${taskId.slice(0, 4)}`,
    description: 'It stalls on restart.',
    originStationId: BUILD,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
    currentRunId: runId,
  });
  await delivered(
    new TaskRunAssigned(TaskId.of(taskId), team.workspaceId, RunId.of(runId)),
  );

  const row = firstOf(
    await db
      .select({
        variantId: schema.dispatch.variantId,
        variantArm: schema.dispatch.variantArm,
        fingerprint: schema.dispatch.stationFingerprint,
        prompt: schema.dispatch.stationConfig,
      })
      .from(schema.dispatch)
      .where(eq(schema.dispatch.id, runId)),
  );

  return { taskId, row };
};

describe('a station variant at dispatch', () => {
  it('orders the tasks its hash picks on the variant, the rest on the live config, and records each run’s arm', async () => {
    const variantId = randomUUID();

    expect(await opened(variantId, 0.5)).toEqual({ outcome: 'opened' });

    const runs = [];
    for (let each = 0; each < 16; each += 1) {
      runs.push(await dispatched());
    }

    for (const { taskId, row } of runs) {
      expect(row?.variantId).toBe(variantId);
      expect(row?.variantArm).toBe(
        armOf({ id: variantId, share: 0.5 }, taskId, sha256),
      );
    }

    const onVariant = runs.filter(({ row }) => row?.variantArm === 'variant');
    const onLive = runs.filter(({ row }) => row?.variantArm === 'live');

    expect(onVariant.length).toBeGreaterThan(0);
    expect(onLive.length).toBeGreaterThan(0);
    expect(new Set(onVariant.map(({ row }) => row?.prompt?.prompt))).toEqual(
      new Set(['Build it, and test the order first.']),
    );
    expect(new Set(onLive.map(({ row }) => row?.prompt?.prompt))).toEqual(
      new Set(['Build it.']),
    );
    expect(onVariant[0]?.row?.fingerprint).not.toBe(
      onLive[0]?.row?.fingerprint,
    );

    await variants().close(StationId.of(BUILD), variantId);

    const after = await dispatched();

    expect(after.row?.variantId).toBeNull();
    expect(after.row?.prompt?.prompt).toBe('Build it.');
  });

  it('runs one variant per station, and none while the line’s canary is off', async () => {
    const first = randomUUID();

    expect(await opened(first, 0.3)).toEqual({ outcome: 'opened' });
    expect(await opened(randomUUID(), 0.3)).toMatchObject({
      outcome: 'refused',
      reason: 'station-has-variant',
    });

    await db
      .update(schema.line)
      .set({
        maintenance: {
          enabled: true,
          station: 'build',
          maxOpen: 2,
          file: 'ask',
          search: 'automatic',
          canary: {
            enabled: false,
            share: 0.3,
            window: '14d',
            margin: 0.05,
            harmMargin: 0.1,
            onPass: 'suggest',
          },
        },
      })
      .where(eq(schema.line.id, DELIVERY));

    expect(await variants().at(StationId.of(BUILD))).toBeNull();
    expect((await dispatched()).row?.variantId).toBeNull();

    await db
      .update(schema.line)
      .set({ maintenance: null })
      .where(eq(schema.line.id, DELIVERY));
    await variants().close(StationId.of(BUILD), first);
  });
});
