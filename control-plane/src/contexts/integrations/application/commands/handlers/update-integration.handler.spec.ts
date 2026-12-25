import { UpdateIntegrationHandler } from '@integrations/application/commands/handlers/update-integration.handler';
import { UpdateIntegrationCommand } from '@integrations/application/commands/update-integration.command';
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
  CROWDED,
  LINEAR,
  SLACK,
  specs,
  storedAt,
  transaction,
} from '@integrations/integrations.resources.fake-spec';
import { forbiddenTo } from '@shared-kernel/application/dto/resource-outcomes.dto';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { actorFor } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it, vi } from 'vitest';

const updating = (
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
  const handler = new UpdateIntegrationHandler(
    access(over.isAdmin),
    specs,
    repository,
    enabledTools(over.enabled),
    transaction,
    partial<AgreedDestinations>({ settleBeforeChangeOf }),
  );

  return {
    update: (definition: unknown, version = 3) =>
      handler.execute(
        new UpdateIntegrationCommand(
          'integration_1',
          actorFor('user_1'),
          version,
          definition,
        ),
      ),
    repository,
    settleBeforeChangeOf,
  };
};

describe('UpdateIntegrationHandler', () => {
  it('settles where the connections of the integration may send their tokens before it changes the integration', async () => {
    const { update, repository, settleBeforeChangeOf } = updating();

    await update(LINEAR);

    expect(settleBeforeChangeOf).toHaveBeenCalledExactlyOnceWith(
      storedAt(3).teamId,
      storedAt(3).integration,
    );
    expect(repository.save).toHaveBeenCalledOnce();
  });

  it('settles the connections before it waits for the lines and hooks of the team, and changes the integration while they wait', async () => {
    const steps: string[] = [];
    const noting = <T>(step: string, answer: T) =>
      vi.fn(async () => {
        steps.push(step);
        return answer;
      });
    const repository = definitions({ stored: storedAt(3) });
    repository.save.mockImplementation(noting('saves', undefined));

    await new UpdateIntegrationHandler(
      access(),
      specs,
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
      new UpdateIntegrationCommand(
        'integration_1',
        actorFor('user_1'),
        3,
        LINEAR,
      ),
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
    const { update, repository, settleBeforeChangeOf } = updating();
    settleBeforeChangeOf.mockRejectedValueOnce(
      new ConnectionsStillChangingError('linear'),
    );

    await expect(update(LINEAR)).rejects.toMatchObject({ kind: 'conflict' });

    expect(repository.save).not.toHaveBeenCalled();
  });

  it('replaces the definition of the version it was based on', async () => {
    const { update, repository } = updating();

    expect(await update(LINEAR)).toEqual({
      outcome: 'updated',
      id: 'integration_1',
    });

    const [saved] = repository.save.mock.calls[0];

    expect(saved.version).toBe(3);
    expect(saved.document.hasValue('name', 'Linear')).toBe(true);
  });

  it('rejects a change based on a version no longer current, naming the current one', async () => {
    const { update, repository } = updating();

    expect(await update(LINEAR, 2)).toEqual({
      outcome: 'version-conflict',
      currentVersion: 3,
    });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('names the version that won when another change got there first', async () => {
    const { update } = updating({
      failing: new IntegrationDefinitionVersionConflictError('linear'),
      thenAt: storedAt(4),
    });

    expect(await update(LINEAR)).toEqual({
      outcome: 'version-conflict',
      currentVersion: 4,
    });
  });

  it('answers nothing when the integration was deleted while it changed it', async () => {
    const { update } = updating({
      failing: new IntegrationDefinitionVersionConflictError('linear'),
      thenAt: null,
    });

    expect(await update(LINEAR)).toBeNull();
  });

  it('keeps the integration name it was created for, pointing at the field that tried to move it', async () => {
    const { update, repository } = updating();

    expect(await update(SLACK)).toMatchObject({
      outcome: 'invalid',
      problems: [{ field: FieldPath.dotted('integration') }],
    });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('will not stop offering a tool a station enables', async () => {
    const { update, repository } = updating({
      stored: storedAt(3, ['linear.comment']),
      enabled: ToolUses.of([
        {
          tool: ToolName.of('linear.comment'),
          by: 'the station delivery/implementation',
        },
      ]),
    });

    expect(await update(LINEAR)).toMatchObject({
      outcome: 'in-use',
      reason: expect.stringContaining('delivery/implementation') as unknown,
    });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('saves none that has more than can be saved', async () => {
    const { update, repository } = updating();

    expect(await update(CROWDED)).toMatchObject({
      outcome: 'invalid',
      problems: [{ reason: 'is at most 100 events' }],
    });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('says what is wrong with one that will not compile', async () => {
    const { update } = updating();

    expect(await update({ integration: 'linear' })).toMatchObject({
      outcome: 'invalid',
    });
  });

  it('answers nothing for an integration it cannot find, and forbids one it may not change', async () => {
    expect(await updating({ stored: null }).update(LINEAR)).toBeNull();
    expect(await updating({ isAdmin: false }).update(LINEAR)).toEqual(
      forbiddenTo('configure'),
    );
  });
});
