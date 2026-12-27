import { AddBuiltInIntegrationCommand } from '@integrations/application/commands/add-built-in-integration.command';
import { AddBuiltInIntegrationHandler } from '@integrations/application/commands/handlers/add-built-in-integration.handler';
import type { IntegrationCreation } from '@integrations/application/services/integration-creation.service';
import { OfferedIntegrations } from '@integrations/application/services/offered-integrations.service';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { actorFor } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const adding = (hasClient = false) => {
  const create = vi.fn<IntegrationCreation['create']>(async () => ({
    outcome: 'created',
    id: 'integration_1',
    replayed: false,
  }));
  const offered = new OfferedIntegrations({
    of: () =>
      hasClient ? { id: 'client', secret: 'secret', issuer: null } : null,
  });

  return {
    create,
    offered,
    handler: new AddBuiltInIntegrationHandler(
      offered,
      partial<IntegrationCreation>({ create }),
      { generate: () => 'key_1' },
    ),
  };
};

const command = (integration: string) =>
  new AddBuiltInIntegrationCommand('team_1', integration, actorFor('ada'));

describe('AddBuiltInIntegrationHandler', () => {
  it('adds the built-in definition', async () => {
    const { handler, create } = adding();

    expect(await handler.execute(command('linear'))).toEqual({
      outcome: 'created',
      id: 'integration_1',
      replayed: false,
    });
    expect(create.mock.calls).toMatchObject([
      [{ teamId: 'team_1', definition: { integration: 'linear' } }],
    ]);
  });

  it('offers Slack only where the deployment has a client for it', async () => {
    expect(await adding().handler.execute(command('slack'))).toBeNull();
    expect(await adding(true).handler.execute(command('slack'))).not.toBeNull();
    expect(adding().offered.all.map((each) => each.key.value)).toEqual([
      'linear',
    ]);
  });

  it('knows no other', async () => {
    expect(await adding().handler.execute(command('jira'))).toBeNull();
  });
});
