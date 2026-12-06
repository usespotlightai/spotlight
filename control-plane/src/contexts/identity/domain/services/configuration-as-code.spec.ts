import { changedAsCode } from '@identity/domain/services/configuration-as-code';
import {
  AS_CODE_CASES,
  type AsCodeCase,
} from '@identity/domain/services/configuration-as-code.cases.fake-spec';
import { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const changeFor = (each: AsCodeCase): ConfigurationChange =>
  ConfigurationChange.updated(
    { resource: each.resource, id: 'resource_1', key: 'main' },
    each.by === 'spotlight'
      ? ChangeActor.spotlight(WORKSPACE)
      : ChangeActor.of(
          Actor.of(
            PersonPrincipal.of(UserId.of('user_1')),
            Client.named(each.client),
          ),
          WORKSPACE,
        ),
  );

describe('changedAsCode', () => {
  it.each(AS_CODE_CASES)('$name: counts as code is $counts', (each) => {
    expect(changedAsCode(changeFor(each))).toBe(each.counts);
  });
});
