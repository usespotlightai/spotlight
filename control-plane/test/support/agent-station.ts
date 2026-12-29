import { randomUUID } from 'node:crypto';

import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { eq } from 'drizzle-orm';

import * as schema from './schema';
import { insertStations, projectStations } from './stations';
import type { CreatedTeam } from './team';

export const agentStationOn = async (
  db: DrizzleDatabase,
  { workspaceId, line }: CreatedTeam,
): Promise<string> => {
  const id = randomUUID();
  const completed = line.completed.id.value;

  await db
    .update(schema.station)
    .set({ position: 2 })
    .where(eq(schema.station.id, completed));
  await projectStations(db, [completed]);
  await insertStations(db, {
    id,
    workspaceId: workspaceId.value,
    lineId: line.id.value,
    key: 'build',
    name: 'Build',
    position: 1,
    kind: 'work',
    harness: 'claude-code',
  });

  return id;
};
