import { IDENTITY_EVENT_MATCHERS } from '@identity/application/integration-events/identity.event-matchers';
import {
  AS_CODE_CASES,
  type AsCodeCase,
} from '@identity/domain/services/configuration-as-code.cases.fake-spec';
import { CONFIGURATION_CHANGED_AS_CODE } from '@shared-kernel/application/integration-events/configuration-changed-as-code.integration-event';
import type { ConfigurationChanged } from '@shared-kernel/domain/events/configuration-changed';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const changedIn = (each: AsCodeCase): ConfigurationChanged => ({
  kind: `${each.resource}.updated`,
  change: ConfigurationChange.updated(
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
  ),
});

const published = (event: DomainEvent) =>
  IDENTITY_EVENT_MATCHERS.flatMap((each) => {
    const mapped = each.map(event, new Date());

    return mapped ? [mapped] : [];
  });

describe('IDENTITY_EVENT_MATCHERS', () => {
  it.each(AS_CODE_CASES)('$name: counts as code is $counts', (each) => {
    expect(published(changedIn(each))).toEqual(
      each.counts
        ? [{ kind: CONFIGURATION_CHANGED_AS_CODE, workspaceId: 'ws_1' }]
        : [],
    );
  });

  it('says nothing for an event that changes no configuration', () => {
    expect(published({ kind: 'workspace.created' })).toEqual([]);
  });
});
