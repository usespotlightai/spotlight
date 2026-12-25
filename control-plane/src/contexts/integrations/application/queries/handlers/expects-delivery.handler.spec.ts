import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import type { WebhookProviderPort } from '@integrations/application/ports/webhook-provider.port';
import { ExpectsDeliveryQuery } from '@integrations/application/queries/expects-delivery.query';
import { ExpectsDeliveryHandler } from '@integrations/application/queries/handlers/expects-delivery.handler';
import { ProviderForDelivery } from '@integrations/application/services/provider-for-delivery.service';
import { WebhookProviders } from '@integrations/application/services/webhook-providers.service';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const provider = (key: string) =>
  partial<WebhookProviderPort>({
    key,
    isSigned: (headers) => headers['x-signature'] !== undefined,
  });

const handler = new ExpectsDeliveryHandler(
  new ProviderForDelivery(WebhookProviders.of([provider('github')]), {
    find: async (_team, key) =>
      key.value === 'linear' ? provider('linear') : null,
    all: async () => [],
  }),
  partial<WorkspaceReaderPort>({
    identifyTeam: async (_slug, teamKey) =>
      teamKey === 'platform'
        ? { workspaceId: WorkspaceId.of('ws_1'), teamId: TeamId.of('team_1') }
        : null,
  }),
);

const TEAM = { slug: 'acme', teamKey: 'platform' };

const SIGNED = { 'x-signature': 'right or wrong' };

describe('ExpectsDeliveryHandler', () => {
  it.each([
    [
      'a signed one for an integration of Spotlight',
      'github',
      null,
      SIGNED,
      true,
    ],
    ['one that nobody signed', 'github', null, {}, false],
    ['one for an integration that is not there', 'linear', null, SIGNED, false],
    ['one for a name that no integration can have', '?', null, SIGNED, false],
    ['a signed one for an integration of a team', 'linear', TEAM, SIGNED, true],
    ['one of a team that nobody signed', 'linear', TEAM, {}, false],
    [
      'one for a team that is not there',
      'linear',
      { slug: 'acme', teamKey: 'nobody' },
      SIGNED,
      false,
    ],
  ])('answers for %s', async (_what, integration, to, headers, expected) => {
    expect(
      await handler.execute(new ExpectsDeliveryQuery(integration, to, headers)),
    ).toBe(expected);
  });
});
