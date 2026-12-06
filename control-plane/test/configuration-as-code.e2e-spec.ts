import { randomUUID } from 'node:crypto';

import {
  AS_CODE_CASES,
  type AsCodeCase,
} from '@identity/domain/services/configuration-as-code.cases.fake-spec';
import { IssuedTokenGrant } from '@identity/domain/value-objects/issued-token-grant.vo';
import { OidcTrustId } from '@identity/domain/value-objects/oidc-trust-id.vo';
import { TokenScopes } from '@identity/domain/value-objects/token-scopes.vo';
import { WorkspaceTokenId } from '@identity/domain/value-objects/workspace-token-id.vo';
import { DrizzleConfigurationAudit } from '@identity/infrastructure/persistence/drizzle/configuration-audit';
import { DrizzleConfigurationAsCode } from '@identity/infrastructure/persistence/drizzle/readers/configuration-as-code.reader';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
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

const actorFor = (
  each: AsCodeCase,
  workspaceId: WorkspaceId,
  token: { trustId: string } | null,
): ChangeActor => {
  if (each.by === 'spotlight') {
    return ChangeActor.spotlight(workspaceId);
  }

  const principal = token
    ? IssuedTokenGrant.principal({
        tokenId: WorkspaceTokenId.of('token_1'),
        workspaceId,
        scopes: TokenScopes.named(['configure']),
        issuedBy: UserId.of('user_1'),
        issuedByTrustId: OidcTrustId.of(token.trustId),
      })
    : PersonPrincipal.of(UserId.of('user_1'));

  return ChangeActor.of(
    Actor.of(principal, Client.named(each.client)),
    workspaceId,
  );
};

const changedIn = async (
  each: AsCodeCase,
  token: { trustId: string } | null = null,
): Promise<WorkspaceId> => {
  const workspaceId = WorkspaceId.of(`as-code-${randomUUID().slice(0, 8)}`);
  workspaces.push(workspaceId.value);

  await new DrizzleConfigurationAudit(new DrizzleContext(db)).record(
    ConfigurationChange.updated(
      { resource: each.resource, id: 'resource_1', key: 'main' },
      actorFor(each, workspaceId, token),
    ),
  );

  return workspaceId;
};

describe('whether a workspace changed its configuration as code', () => {
  const reader = () => new DrizzleConfigurationAsCode(new DrizzleContext(db));

  it.each(AS_CODE_CASES)('$name: counts as code is $counts', async (each) => {
    await expect(reader().changedAsCodeIn(await changedIn(each))).resolves.toBe(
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

    await expect(reader().changedAsCodeIn(workspaceId)).resolves.toBe(true);
  });

  it('finds nothing in a workspace without changes', async () => {
    await expect(
      reader().changedAsCodeIn(WorkspaceId.of(`as-code-${randomUUID()}`)),
    ).resolves.toBe(false);
  });
});
