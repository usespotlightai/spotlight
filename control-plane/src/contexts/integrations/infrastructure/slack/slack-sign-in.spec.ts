import type { SlackManagerApp } from '@integrations/infrastructure/slack/slack-sign-in';
import { SlackSignIn } from '@integrations/infrastructure/slack/slack-sign-in';
import {
  FakeSlack,
  SLACK_ADDRESSES,
} from '@integrations/infrastructure/slack/slack.fake-spec';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const ADA = UserId.of('user_ada');
const WORKSPACE = WorkspaceId.of('ws_1');

const signingIn = (
  manager: SlackManagerApp | null = { id: 'manager', secret: 'shh' },
) => {
  const slack = new FakeSlack();
  const spent = new Set<string>();
  let now = new Date('2026-12-27T09:00:00.000Z');

  return {
    slack,
    later: (minutes: number) => {
      now = new Date(now.getTime() + minutes * 60_000);
    },
    signIn: new SlackSignIn(
      manager,
      SLACK_ADDRESSES.callback,
      'a-secret',
      {
        spend: async (nonce) => {
          const isNew = !spent.has(nonce);
          spent.add(nonce);

          return isNew;
        },
      },
      partial<ClockPort>({ now: () => now }),
      slack.fetch,
    ),
  };
};

const stateOf = (url: string): string =>
  new URL(url).searchParams.get('state') ?? '';

describe('SlackSignIn', () => {
  it('asks for what it takes to manage apps', () => {
    const { url } = signingIn().signIn.toConnect({
      workspaceId: WORKSPACE,
      by: ADA,
    });
    const asked = new URL(url).searchParams;

    expect(asked.get('client_id')).toBe('manager');
    expect(asked.get('user_scope')).toBe(
      'app_configurations:read,app_configurations:write,managed_apps:install',
    );
    expect(asked.get('redirect_uri')).toBe(SLACK_ADDRESSES.callback);
  });

  it('is not available without a manager app', () => {
    expect(signingIn(null).signIn.available).toBe(false);
  });

  it('takes the same person back once, in the same browser and in time', async () => {
    const { signIn, later } = signingIn();
    const { url, nonce } = signIn.toInstall(
      { workspaceId: WORKSPACE, by: ADA, agentId: AgentId.of('agent_1') },
      'https://slack.com/oauth/v2/authorize?client_id=1',
    );
    const state = stateOf(url);
    const back = { state, nonce, viewer: ADA };

    expect(await signIn.returned({ ...back, nonce: 'other' })).toBeNull();
    expect(
      await signIn.returned({ ...back, viewer: UserId.of('user_eve') }),
    ).toBeNull();
    expect(await signIn.returned({ ...back, state: `${state}x` })).toBeNull();
    expect((await signIn.returned(back))?.agentId?.value).toBe('agent_1');
    expect(await signIn.returned(back)).toBeNull();

    const late = signIn.toConnect({ workspaceId: WORKSPACE, by: ADA });
    later(11);
    expect(
      await signIn.returned({
        state: stateOf(late.url),
        nonce: late.nonce,
        viewer: ADA,
      }),
    ).toBeNull();
  });

  it('exchanges the code for the token of the person', async () => {
    const { signIn, slack } = signingIn();
    const grant = await signIn.connected('code');

    expect(grant).toMatchObject({ slackTeamId: 'T1', slackTeamName: 'Acme' });
    expect(grant?.token.value).toBe('xoxp-manager');
    expect(slack.calls[0]?.form).toMatchObject({ code: 'code' });

    slack.answers.set('oauth.v2.access', { ok: false, error: 'invalid_code' });
    expect(await signIn.connected('code')).toBeNull();
  });
});
