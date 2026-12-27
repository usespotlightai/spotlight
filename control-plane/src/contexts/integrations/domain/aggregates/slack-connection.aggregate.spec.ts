import { SlackConnection } from '@integrations/domain/aggregates/slack-connection.aggregate';
import { OtherSlackWorkspaceError } from '@integrations/domain/exceptions/other-slack-workspace.error';
import { SlackDisconnectingError } from '@integrations/domain/exceptions/slack-disconnecting.error';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-27T09:00:00.000Z');

const signedIn = (slackTeamId = 'T1', token = 'xoxp-1') => ({
  slackTeamId,
  slackTeamName: 'Acme',
  token: AccessToken.of(token),
  by: UserId.of('user_ada'),
  at: AT,
});

const connected = () =>
  SlackConnection.connect(WorkspaceId.of('ws_1'), signedIn());

const kindsOf = (connection: SlackConnection) =>
  connection.pullEvents().map((each) => each.kind);

describe('SlackConnection', () => {
  it('tells that it was connected', () => {
    expect(kindsOf(connected())).toEqual(['slack.connected']);
  });

  it('takes a new token for the same Slack workspace only', () => {
    const connection = connected();
    connection.pullEvents();
    const again = connection.reconnected(signedIn('T1', 'xoxp-2'));

    expect(again.token.value).toBe('xoxp-2');
    expect(kindsOf(again)).toEqual(['slack.connected']);
    expect(() => connection.reconnected(signedIn('T2'))).toThrow(
      OtherSlackWorkspaceError,
    );
  });

  it('stays until its apps are gone, and takes nobody back meanwhile', () => {
    const connection = connected();
    connection.pullEvents();
    const leaving = connection.disconnected(AT);

    expect(leaving.isActive).toBe(false);
    expect(kindsOf(leaving)).toEqual(['slack.disconnected']);

    const again = leaving.disconnected(new Date(AT.getTime() + 60_000));

    expect(again.disconnectedAt).toEqual(AT);
    expect(kindsOf(again)).toEqual(['slack.disconnected']);
    expect(() => leaving.reconnected(signedIn())).toThrow(
      SlackDisconnectingError,
    );
  });
});
