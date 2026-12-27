import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import { SlackAppPicture } from '@integrations/domain/value-objects/slack-app-picture.vo';
import { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import { SlackApi } from '@integrations/infrastructure/slack/slack-api';
import {
  FakeSlack,
  SLACK_ADDRESSES,
} from '@integrations/infrastructure/slack/slack.fake-spec';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const MANAGER = AccessToken.of('xoxp-manager');
const APP = SlackAppId.of('A1APP');
const BOT = SlackBot.of({ userId: 'U0BOT', token: AccessToken.of('xoxb-1') });
const PLACE = { channel: 'C1', thread: '1700.1' };

const api = () => {
  const slack = new FakeSlack();

  return {
    slack,
    api: new SlackApi(
      SLACK_ADDRESSES,
      slack.fetch,
      partial<ClockPort>({ now: () => NOW }),
    ),
  };
};

describe('SlackApi', () => {
  it('creates an app that hears mentions at the address of Spotlight', async () => {
    const { slack, api: calling } = api();
    const credentials = await calling.createApp(MANAGER, 'Juno');

    expect(credentials.appId.value).toBe('A1APP');
    expect(credentials.signingSecret.value).toBe('signing-secret-1');

    const [call] = slack.calls;

    expect(call.authorization).toBe('Bearer xoxp-manager');
    expect(JSON.parse(call.form['manifest'] ?? '')).toMatchObject({
      display_information: { name: 'Juno' },
      features: { bot_user: { display_name: 'Juno' } },
      oauth_config: { redirect_urls: [SLACK_ADDRESSES.callback] },
      settings: {
        event_subscriptions: { request_url: SLACK_ADDRESSES.events },
      },
    });
  });

  it('sends the picture of an app as a file', async () => {
    const { slack, api: calling } = api();

    await calling.setPicture(
      MANAGER,
      APP,
      SlackAppPicture.of({ shape: 'star', color: 'amber' }),
    );
    expect(slack.lastCalled('apps.icon.set')).toMatchObject({
      authorization: 'Bearer xoxp-manager',
      form: { app_id: 'A1APP', file: 'star-amber.png' },
    });

    const [file] = slack.lastCalled('apps.icon.set')?.files ?? [];

    expect(file.type).toBe('image/png');
    expect(Buffer.from(await file.arrayBuffer()).toString('latin1')).toMatch(
      /^.PNG/,
    );
  });

  it.each(['invalid_app', 'app_edit_disabled', 'invalid_icon_size'])(
    'does not try a picture again after %s',
    async (error) => {
      const { slack, api: calling } = api();

      slack.answers.set('apps.icon.set', { ok: false, error });
      await expect(
        calling.setPicture(
          MANAGER,
          APP,
          SlackAppPicture.of({ shape: 'star', color: 'amber' }),
        ),
      ).rejects.toMatchObject({ retryable: false });
    },
  );

  it('installs an app and learns its bot user', async () => {
    const { api: calling } = api();
    const install = await calling.install(MANAGER, APP);

    expect(install).toMatchObject({
      kind: 'installed',
      bot: { userId: 'UA1APP' },
    });
  });

  it('sends a person only to Slack when Slack wants one', async () => {
    const { slack, api: calling } = api();
    const refusing = (oauth_authorize_url: string) =>
      slack.answers.set('apps.managedInstall', {
        ok: false,
        error: 'app_approval_request_eligible',
        oauth_authorize_url,
      });

    refusing('https://slack.com/oauth/v2/authorize?client_id=1');
    expect(await calling.install(MANAGER, APP)).toEqual({
      kind: 'needs-person',
      installUrl: 'https://slack.com/oauth/v2/authorize?client_id=1',
    });

    refusing('https://slack.com.evil.example/authorize');
    expect(await calling.install(MANAGER, APP)).toEqual({
      kind: 'needs-person',
      installUrl: null,
    });
  });

  it('counts an app that is gone as deleted', async () => {
    const { slack, api: calling } = api();

    slack.answers.set('apps.manifest.delete', {
      ok: false,
      error: 'app_not_found',
    });
    await expect(calling.deleteApp(MANAGER, APP)).resolves.toBeUndefined();
  });

  it.each(['org_login_required', 'two_factor_setup_required'])(
    'tries to delete an app again after %s',
    async (error) => {
      const { slack, api: calling } = api();

      slack.answers.set('apps.manifest.delete', { ok: false, error });
      await expect(calling.deleteApp(MANAGER, APP)).rejects.toMatchObject({
        retryable: true,
      });
    },
  );

  it('says whether trying again can help', async () => {
    const { slack, api: calling } = api();

    slack.answers.set('apps.manifest.delete', {
      ok: false,
      error: 'token_revoked',
    });
    await expect(calling.deleteApp(MANAGER, APP)).rejects.toMatchObject({
      retryable: false,
    });

    slack.answers.set('apps.manifest.delete', {
      ok: false,
      error: 'internal_error',
    });
    await expect(calling.deleteApp(MANAGER, APP)).rejects.toMatchObject({
      retryable: true,
    });
  });

  it('waits as long as Slack asks', async () => {
    const { slack, api: calling } = api();

    slack.answers.set(
      'chat.postMessage',
      new Response('', { status: 429, headers: { 'retry-after': '20' } }),
    );

    const refusal = calling.post(BOT, PLACE, 'Hello');

    await expect(refusal).rejects.toBeInstanceOf(UpstreamLimitError);
    await expect(refusal).rejects.toMatchObject({
      resetsAt: new Date('2026-12-27T09:00:20.000Z'),
    });
  });

  it('trusts the address of a person only where it is their own Slack workspace', async () => {
    const { slack, api: calling } = api();
    const user = (over: object) =>
      slack.answers.set('users.info', {
        ok: true,
        user: {
          team_id: 'T1',
          name: 'ada',
          profile: { email: 'ada@example.com' },
          ...over,
        },
      });

    user({});
    expect(await calling.person(BOT, 'T1', 'U1')).toEqual({
      name: 'ada',
      email: 'ada@example.com',
    });

    user({ team_id: 'T2' });
    expect((await calling.person(BOT, 'T1', 'U1'))?.email).toBeNull();

    user({ is_stranger: true });
    expect((await calling.person(BOT, 'T1', 'U1'))?.email).toBeNull();

    user({ is_bot: true });
    expect(await calling.person(BOT, 'T1', 'U1')).toBeNull();
  });

  it('reads the end of a long thread, over all its pages', async () => {
    const { slack, api: calling } = api();
    const page = (from: number, count: number, next: string) => ({
      ok: true,
      messages: Array.from({ length: count }, (_, at) => ({
        ts: `${from + at}`,
        user: 'U1',
        text: `${from + at}`,
      })),
      response_metadata: { next_cursor: next },
    });

    slack.pages.set('conversations.replies', {
      '': page(0, 200, 'second'),
      second: page(200, 20, ''),
    });

    const read = await calling.thread(BOT, PLACE);

    expect(read).toHaveLength(50);
    expect([read[0]?.at, read[49]?.at]).toEqual(['170', '219']);
  });

  it('knows an app that is out of Slack from a Slack that does not answer', async () => {
    const { slack, api: calling } = api();

    expect(await calling.isInstalled(BOT)).toBe(true);

    slack.answers.set('auth.test', { ok: false, error: 'token_revoked' });
    expect(await calling.isInstalled(BOT)).toBe(false);

    slack.answers.set('auth.test', { ok: false, error: 'internal_error' });
    await expect(calling.isInstalled(BOT)).rejects.toThrow('internal_error');
  });

  it('tells a refusal, where nothing happened, from an answer that leaves it open', async () => {
    const { slack, api: calling } = api();
    const refusal = (error: string): Promise<unknown> => {
      slack.answers.set('chat.postMessage', { ok: false, error });

      return calling
        .post(BOT, PLACE, 'Hello')
        .catch((thrown: unknown) => thrown);
    };

    expect(await refusal('msg_too_long')).toMatchObject({ status: 200 });
    expect(await refusal('fatal_error')).toMatchObject({ status: null });
    expect(await refusal('ratelimited')).toBeInstanceOf(UpstreamLimitError);
  });

  it('stops reading a file that is too large', async () => {
    const { slack, api: calling } = api();
    const url = 'https://files.slack.com/big';

    slack.answers.set(
      '/big',
      new Response('x', { headers: { 'content-length': `${2 ** 30}` } }),
    );
    await expect(calling.file(BOT, url)).rejects.toMatchObject({
      retryable: false,
    });

    slack.answers.set('/big', new Response('small'));
    expect(await calling.file(BOT, url)).toHaveLength(5);
  });

  it('sends its token for a file only to Slack', async () => {
    const { slack, api: calling } = api();

    await expect(
      calling.file(BOT, 'https://files.example.com/secret'),
    ).rejects.toMatchObject({ retryable: false });
    expect(slack.calls).toEqual([]);
  });
});
