import { randomUUID } from 'node:crypto';

import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

import * as schema from './schema';

// A member of the workspace who is on none of its teams: they read all of it.
export const insertReader = async (
  db: DrizzleDatabase,
  workspaceId: WorkspaceId,
): Promise<string> => {
  const reader = randomUUID();

  await db
    .insert(schema.user)
    .values({ id: reader, name: 'Cy', email: `${reader}@example.com` });
  await db.insert(schema.workspaceMember).values({
    workspaceId: workspaceId.value,
    userId: reader,
    role: 'member',
  });

  return reader;
};
