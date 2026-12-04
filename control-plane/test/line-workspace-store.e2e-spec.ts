import { randomUUID } from 'node:crypto';

import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TaskRunAssigned } from '@work/domain/events/task-run-assigned.event';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import * as schema from './support/schema';
import {
  BUILD,
  db,
  delivered,
  openSearchFlow,
  team,
} from './support/search-flow';

openSearchFlow();

const dispatched = async () => {
  const taskId = randomUUID();
  const runId = randomUUID();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/store-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: BUILD,
    title: `Keep it ${taskId.slice(0, 4)}`,
    description: 'It runs where the workspace keeps working copies.',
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
      .select({ order: schema.dispatch.order })
      .from(schema.dispatch)
      .where(eq(schema.dispatch.id, runId)),
  );

  return row?.order;
};

describe('a line that names no working copy store', () => {
  afterEach(async () => {
    await db
      .delete(schema.workspaceRunners)
      .where(eq(schema.workspaceRunners.workspaceId, team.workspaceId.value));
  });

  it('keeps its runs’ working copies in Spotlight’s archives while the workspace names no store', async () => {
    expect(await dispatched()).toMatchObject({
      placement: { workingCopies: { kind: 'spotlight' } },
    });
  });

  it('keeps its runs’ working copies in the store the workspace names', async () => {
    await db.insert(schema.workspaceRunners).values({
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      workingCopyStore: 'pando-eu',
    });

    expect(await dispatched()).toMatchObject({
      placement: { workingCopies: { kind: 'store', store: 'pando-eu' } },
    });
  });
});
