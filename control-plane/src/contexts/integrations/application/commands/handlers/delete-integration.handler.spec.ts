import { DeleteIntegrationCommand } from '@integrations/application/commands/delete-integration.command';
import { DeleteIntegrationHandler } from '@integrations/application/commands/handlers/delete-integration.handler';
import type { AgreedDestinations } from '@integrations/application/services/agreed-destinations.service';
import type { EnabledTools } from '@integrations/application/services/enabled-tools.service';
import { ConnectionsStillChangingError } from '@integrations/domain/exceptions/connections-still-changing.error';
import { IntegrationDefinitionVersionConflictError } from '@integrations/domain/exceptions/integration-definition-version-conflict.error';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { ToolUses } from '@integrations/domain/value-objects/tool-uses.vo';
import {
  access,
  definitions,
  enabledTools,
  storedAt,
  transaction,
} from '@integrations/integrations.resources.fake-spec';
import { forbiddenTo } from '@shared-kernel/application/dto/resource-outcomes.dto';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { actorFor } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it, vi } from 'vitest';

const deleting = (
  over: {
    isAdmin?: boolean;
    enabled?: ToolUses;
  } & Parameters<typeof definitions>[0] = {},
) => {
  const repository = definitions({ stored: storedAt(3), ...over });
  const settleBeforeChangeOf = vi.fn(
    async (_team: TeamId, _integration: IntegrationKey) => {
      expect(repository.save).not.toHaveBeenCalled();
    },
  );
  const handler = new DeleteIntegrationHandler(
    access(over.isAdmin),
    repository,
    enabledTools(over.enabled),
    transaction,
    partial<AgreedDestinations>({ settleBeforeChangeOf }),
  );

  return {
    remove: (version = 3) =>
      handler.execute(
        new DeleteIntegrationCommand(
          'integration_1',
          actorFor('user_1'),
          version,
        ),
      ),
    repository,
    settleBeforeChangeOf,
  };
};

describe('DeleteIntegrationHandler', () => {
  it('settles where the connections of the integration may send their tokens before it deletes the integration', async () => {
    const { remove, repository, settleBeforeChangeOf } = deleting();

    await remove();

    expect(settleBeforeChangeOf).toHaveBeenCalledExactlyOnceWith(
      storedAt(3).teamId,
      storedAt(3).integration,
    );
    expect(repository.save).toHaveBeenCalledOnce();
  });

  it('settles the connections before it waits for the lines and hooks of the team, and deletes the integration while they wait', async () => {
    const steps: string[] = [];
    const noting = <T>(step: string, answer: T) =>
      vi.fn(async () => {
        steps.push(step);
        return answer;
      });
    const repository = definitions({ stored: storedAt(3) });
    repository.save.mockImplementation(noting('saves', undefined));

    await new DeleteIntegrationHandler(
      access(),
      repository,
      partial<EnabledTools>({
        lock: noting('locks', undefined),
        onTeam: noting('reads the uses', ToolUses.none()),
      }),
      {
        inTransaction: async (work) => {
          steps.push('begins');
          const done = await work();
          steps.push('commits');
          return done;
        },
      },
      partial<AgreedDestinations>({
        settleBeforeChangeOf: noting('settles', undefined),
      }),
    ).execute(
      new DeleteIntegrationCommand('integration_1', actorFor('user_1'), 3),
    );

    expect(steps).toEqual([
      'settles',
      'begins',
      'locks',
      'reads the uses',
      'saves',
      'commits',
    ]);
  });

  it('changes nothing where a connection of the integration cannot be settled', async () => {
    const { remove, repository, settleBeforeChangeOf } = deleting();
    settleBeforeChangeOf.mockRejectedValueOnce(
      new ConnectionsStillChangingError('linear'),
    );

    await expect(remove()).rejects.toMatchObject({ kind: 'conflict' });

    expect(repository.save).not.toHaveBeenCalled();
  });

  it('keeps an integration that an agent may use as a whole', async () => {
    const { remove, repository } = deleting({
      enabled: ToolUses.of([
        { tool: storedAt(3).integration, by: 'the agent juno' },
      ]),
    });

    expect(await remove()).toEqual({
      outcome: 'in-use',
      reason:
        'Integration linear would stop offering tools in use. Tools in use: linear (used by the agent juno)',
    });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('deletes the requested version', async () => {
    const { remove, repository } = deleting();

    expect(await remove()).toEqual({ outcome: 'deleted' });

    const [saved] = repository.save.mock.calls[0];

    expect(saved.isDeleted).toBe(true);
  });

  it('does not delete a version no longer current, naming the current one', async () => {
    const { remove, repository } = deleting();

    expect(await remove(2)).toEqual({
      outcome: 'version-conflict',
      currentVersion: 3,
    });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('names the version that won when a change got there first', async () => {
    const { remove } = deleting({
      failing: new IntegrationDefinitionVersionConflictError('linear'),
      thenAt: storedAt(4),
    });

    expect(await remove()).toEqual({
      outcome: 'version-conflict',
      currentVersion: 4,
    });
  });

  it('will not delete an integration whose tools a station enables', async () => {
    const { remove, repository } = deleting({
      stored: storedAt(3, ['linear.comment']),
      enabled: ToolUses.of([
        {
          tool: ToolName.of('linear.comment'),
          by: 'the station delivery/implementation',
        },
      ]),
    });

    expect(await remove()).toMatchObject({ outcome: 'in-use' });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('answers nothing for an integration it cannot find, and forbids one it may not delete', async () => {
    expect(await deleting({ stored: null }).remove()).toBeNull();
    expect(await deleting({ isAdmin: false }).remove()).toEqual(
      forbiddenTo('configure'),
    );
  });
});
