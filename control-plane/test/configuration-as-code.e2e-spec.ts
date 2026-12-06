import { randomUUID } from 'node:crypto';

import {
  AS_CODE_CASES,
  type AsCodeCase,
} from '@identity/domain/services/configuration-as-code.cases.fake-spec';
import { DrizzleConfigurationAsCode } from '@identity/infrastructure/persistence/drizzle/readers/configuration-as-code.reader';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';

let database: TestDatabase;
let db: DrizzleDatabase;
const workspaces: string[] = [];

beforeAll(async () => {
  database = await openDatabase('configuration_as_code');
  db = database.db;
}, 60_000);

afterAll(async () => {
  await db
    .delete(schema.configurationChange)
    .where(inArray(schema.configurationChange.workspaceId, workspaces));
  await database.close();
});

const changedIn = async (
  each: AsCodeCase,
  token: { trustId: string } | null = null,
): Promise<WorkspaceId> => {
  const workspaceId = `as-code-${randomUUID().slice(0, 8)}`;
  workspaces.push(workspaceId);

  await db.insert(schema.configurationChange).values({
    workspaceId,
    resource: each.resource,
    resourceId: 'resource_1',
    key: 'main',
    action: 'updated',
    ...(each.by === 'spotlight'
      ? { actor: 'spotlight' as const }
      : token
        ? {
            actor: 'token' as const,
            userId: 'user_1',
            tokenId: 'token_1',
            trustId: token.trustId,
            client: each.client,
          }
        : { actor: 'person' as const, userId: 'user_1', client: each.client }),
  });

  return WorkspaceId.of(workspaceId);
};

describe('whether a workspace changed its configuration as code', () => {
  const reader = () => new DrizzleConfigurationAsCode(new DrizzleContext(db));

  it.each(AS_CODE_CASES)('$name: counts as code is $counts', async (each) => {
    await expect(reader().appliedIn(await changedIn(each))).resolves.toBe(
      each.counts,
    );
  });

  it('counts an apply by CI that signed in through an OIDC trust', async () => {
    const workspaceId = await changedIn(
      {
        name: 'CI applies a line',
        by: 'someone',
        client: 'terraform-provider/0.2.0',
        resource: 'line',
        counts: true,
      },
      { trustId: 'trust_1' },
    );

    await expect(reader().appliedIn(workspaceId)).resolves.toBe(true);
  });

  it('finds nothing in a workspace without changes', async () => {
    await expect(
      reader().appliedIn(WorkspaceId.of(`as-code-${randomUUID()}`)),
    ).resolves.toBe(false);
  });
});
