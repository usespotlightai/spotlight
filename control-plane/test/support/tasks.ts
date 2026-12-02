import { randomUUID } from 'node:crypto';

import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';

import * as schema from './schema';
import type { CreatedTeam } from './team';

export const insertedTaskWithoutEvents = async (
  db: DrizzleDatabase,
  team: CreatedTeam,
  title = 'Add a route',
): Promise<string> => {
  const id = randomUUID();

  await db.insert(schema.task).values({
    id,
    branch: `feat/test-${id}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: team.stationId.value,
    title,
    createdById: team.owner.value,
  });

  return id;
};
