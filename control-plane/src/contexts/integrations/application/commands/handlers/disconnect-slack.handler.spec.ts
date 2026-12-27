import type {
  WorkspaceAccessPort,
  WorkspaceMembership,
} from '@identity/application/ports/workspace-access.port';
import { DisconnectSlackCommand } from '@integrations/application/commands/disconnect-slack.command';
import { DisconnectSlackHandler } from '@integrations/application/commands/handlers/disconnect-slack.handler';
import { SlackAdministration } from '@integrations/application/services/slack-administration.service';
import { SlackConnection } from '@integrations/domain/aggregates/slack-connection.aggregate';
import type { SlackConnectionRepository } from '@integrations/domain/repositories/slack-connection.repository';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');
const ADA = UserId.of('user_ada');

const connected = () => {
  const connection = SlackConnection.connect(WORKSPACE, {
    slackTeamId: 'T1',
    slackTeamName: 'Acme',
    token: AccessToken.of('xoxp-1'),
    by: ADA,
    at: NOW,
  });
  connection.pullEvents();

  return connection;
};

const disconnecting = (
  existing: SlackConnection | null,
  membership: Partial<WorkspaceMembership> | null = {
    isAdmin: true,
    workspaceId: WORKSPACE,
  },
) => {
  const save = vi.fn(async (_: SlackConnection) => {});
  const ended = new DisconnectSlackHandler(
    new SlackAdministration(
      partial<WorkspaceAccessPort>({
        inWorkspace: async () =>
          membership && partial<WorkspaceMembership>(membership),
      }),
    ),
    partial<SlackConnectionRepository>({ of: async () => existing, save }),
    partial<TransactionPort>({ inTransaction: (work) => work() }),
    partial<ClockPort>({ now: () => NOW }),
  ).execute(new DisconnectSlackCommand('acme', ADA.value));

  return { ended, save };
};

describe('DisconnectSlackHandler', () => {
  it('starts to leave Slack, and starts again where that did not end', async () => {
    const leaving = connected().disconnected(new Date(NOW.getTime() - 60_000));
    leaving.pullEvents();

    for (const existing of [connected(), leaving]) {
      const { ended, save } = disconnecting(existing);

      expect(await ended).toBe(true);
      expect(save.mock.calls[0]?.[0].isActive).toBe(false);
      expect(
        save.mock.calls[0]?.[0].pullEvents().map((each) => each.kind),
      ).toEqual(['slack.disconnected']);
    }
  });

  it('finds nothing without a connection, or for one who does not see the workspace', async () => {
    expect(await disconnecting(null).ended).toBe(false);
    expect(await disconnecting(connected(), null).ended).toBe(false);
  });

  it('refuses one who is no admin', async () => {
    const { ended, save } = disconnecting(connected(), { isAdmin: false });

    await expect(ended).rejects.toThrow('Only a workspace admin');
    expect(save).not.toHaveBeenCalled();
  });
});
