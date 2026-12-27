import { AgentSlackApp } from '@integrations/domain/aggregates/agent-slack-app.aggregate';
import { SlackAppBeingCreatedError } from '@integrations/domain/exceptions/slack-app-being-created.error';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ClientSecret } from '@integrations/domain/value-objects/client-secret.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import { SlackAppPicture } from '@integrations/domain/value-objects/slack-app-picture.vo';
import { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-27T09:00:00.000Z');
const minutesLater = (minutes: number) =>
  new Date(AT.getTime() + minutes * 60_000);

const claimed = () =>
  AgentSlackApp.claim({
    agentId: AgentId.of('agent_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    slackTeamId: 'T1',
    name: 'Juno',
    at: AT,
  });

const CREDENTIALS = SlackAppCredentials.of({
  appId: SlackAppId.of('A1'),
  clientId: OAuth2ClientId.of('client'),
  clientSecret: ClientSecret.of('client-secret'),
  signingSecret: ClientSecret.of('signing-secret'),
});

const BOT = SlackBot.of({ userId: 'U1', token: AccessToken.of('xoxb-1') });

describe('AgentSlackApp', () => {
  it('goes from creating over waiting to ready, and back when somebody removes it', () => {
    const created = claimed().created(CREDENTIALS);
    const waiting = created.waiting('https://slack.com/install');
    const ready = waiting.installed(BOT);

    expect(claimed().status).toBe('creating');
    expect(waiting.status).toBe('waiting');
    expect(ready.status).toBe('ready');
    expect(ready.installUrl).toBeNull();
    expect(ready.removedAtSlack(minutesLater(5)).status).toBe('waiting');
  });

  it('knows which picture Slack shows, once it is there', () => {
    const picture = SlackAppPicture.of({ shape: 'star', color: 'amber' });
    const other = SlackAppPicture.of({ shape: 'star', color: 'teal' });
    const pictured = claimed().created(CREDENTIALS).pictured(picture);

    expect(() => claimed().pictured(picture)).toThrow(InconsistentStateError);
    expect(pictured.shows(picture)).toBe(true);
    expect(pictured.shows(other)).toBe(false);
    expect(pictured.withUnknownPicture().shows(picture)).toBe(false);
  });

  it('lets nobody else create it while somebody does', () => {
    expect(() => claimed().claimedAgain('Juno', minutesLater(1))).toThrow(
      SlackAppBeingCreatedError,
    );
    expect(claimed().claimedAgain('Rowan', minutesLater(2)).claimedAt).toEqual(
      minutesLater(2),
    );
    expect(claimed().released().claimedAgain('Juno', AT).claimedAt).toEqual(AT);
  });

  it('installs itself until somebody takes it out of Slack, and again once a person asked', () => {
    const waiting = claimed().created(CREDENTIALS).waiting(null);
    const removed = waiting.installed(BOT).removedAtSlack(minutesLater(5));

    expect(claimed().installsItself).toBe(false);
    expect(waiting.installsItself).toBe(true);
    expect(waiting.installed(BOT).installsItself).toBe(false);
    expect(removed.installsItself).toBe(false);
    expect(removed.installUrl).toBeNull();
    expect(removed.waiting('https://slack.com/i').installsItself).toBe(true);
    expect(removed.installed(BOT).removedAt).toBeNull();
    expect(waiting.removedAtSlack(minutesLater(5))).toBe(waiting);
  });

  it('is created once, and installed only then', () => {
    expect(() => claimed().installed(BOT)).toThrow(InconsistentStateError);
    expect(() => claimed().created(CREDENTIALS).created(CREDENTIALS)).toThrow(
      InconsistentStateError,
    );
  });
});
