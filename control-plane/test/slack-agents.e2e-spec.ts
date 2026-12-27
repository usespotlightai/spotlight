import { createHmac, randomUUID } from 'node:crypto';

import {
  AGENT_COLORS,
  AGENT_SHAPES,
} from '@agents/domain/value-objects/agent-look.vo';
import {
  SLACK_PLATFORM,
  type SlackPlatformPort,
} from '@integrations/application/ports/slack-platform.port';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import { SlackAppPicture } from '@integrations/domain/value-objects/slack-app-picture.vo';
import { OutboundPolicy } from '@integrations/infrastructure/outbound/outbound-policy';
import { FakeSlack } from '@integrations/infrastructure/slack/slack.fake-spec';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import {
  CHANNEL_NOTICES,
  type ChannelNoticesPort,
} from '@work/application/ports/channel-notices.port';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

interface InSlack {
  readonly available: boolean;
  readonly status: string;
  readonly account: string | null;
  readonly agents: readonly {
    readonly agentId: string;
    readonly status: string;
  }[];
}

describe('agents with an app of their own in Slack (e2e)', () => {
  const slack = new FakeSlack();
  const team = `slack-${randomUUID().slice(0, 8)}`;
  let app: INestApplication;
  let db: DrizzleDatabase;
  let seat: Awaited<ReturnType<typeof seatTeam>>;
  let juno: string;
  let rowan: string;

  const http = (
    user: string,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
  ) =>
    served(app)[method](`/api/${path}`).set(TEST_USER_HEADER, user).send(body);

  const read = async (): Promise<InSlack> =>
    bodyOf<InSlack>(
      await http(seat.member, 'get', `workspaces/${team}/slack`).expect(200),
    );

  const added = async (name: string): Promise<string> =>
    bodyOf<{ readonly id: string }>(
      await http(seat.member, 'post', `teams/${team}/agents`, { name }).expect(
        201,
      ),
    ).id;

  const appOf = async (agentId: string) => {
    const row = firstOf(
      await db
        .select()
        .from(schema.agentSlackApp)
        .where(eq(schema.agentSlackApp.agentId, agentId)),
    );

    return row;
  };

  const delivered = async (
    agentId: string,
    event: object,
    { secret }: { readonly secret?: string } = {},
  ) => {
    const appId = (await appOf(agentId))?.appId ?? '';
    const body = JSON.stringify({
      type: 'event_callback',
      api_app_id: appId,
      team_id: 'T1',
      event_id: `Ev${randomUUID()}`,
      event,
    });
    const at = `${Math.floor(Date.now() / 1000)}`;
    const signedWith =
      secret ?? `signing-secret-${appId.replaceAll(/\D/g, '')}`;

    return served(app)
      .post('/api/webhooks/slackagents')
      .set('content-type', 'application/json')
      .set('x-slack-request-timestamp', at)
      .set(
        'x-slack-signature',
        `v0=${createHmac('sha256', signedWith)
          .update(`v0:${at}:${body}`)
          .digest('hex')}`,
      )
      .send(body);
  };

  const threads = () =>
    db
      .select()
      .from(schema.chat)
      .where(
        and(eq(schema.chat.workspaceId, team), eq(schema.chat.scope, 'thread')),
      );

  const messagesOf = (chatId: string) =>
    db
      .select()
      .from(schema.chatMessage)
      .where(eq(schema.chatMessage.chatId, chatId));

  beforeAll(async () => {
    app = await openApp(
      (module) =>
        module
          .overrideProvider(OutboundPolicy)
          .useValue({ fetch: slack.fetch, allow: () => {} }),
      {
        env: {
          SLACK_MANAGER_CLIENT_ID: 'manager',
          SLACK_MANAGER_CLIENT_SECRET: 'manager-secret',
        },
      },
    );
    db = app.get<DrizzleDatabase>(DRIZZLE);
    seat = await seatTeam(db, team);
    slack.answers.set('users.info', {
      ok: true,
      user: {
        team_id: 'T1',
        name: 'member',
        profile: { email: await emailOf(seat.member) },
      },
    });
    juno = await added('Juno');
    rowan = await added('Rowan');
  });

  afterAll(async () => {
    await app.close();
  });

  const emailOf = async (userId: string): Promise<string> => {
    const row = firstOf(
      await db
        .select({ email: schema.user.email })
        .from(schema.user)
        .where(eq(schema.user.id, userId)),
    );

    return row?.email ?? '';
  };

  it('lets only an admin connect the workspace, and then gives each agent an app', async () => {
    expect(await read()).toEqual({
      available: true,
      status: 'not-connected',
      account: null,
      agents: [],
    });

    await http(seat.member, 'post', `workspaces/${team}/slack/connect`).expect(
      403,
    );

    const started = await http(
      seat.owner,
      'post',
      `workspaces/${team}/slack/connect`,
    ).expect(200);
    const { url } = bodyOf<{ readonly url: string }>(started);
    const cookie =
      ([] as string[])
        .concat(started.headers['set-cookie'] ?? [])
        .join(';')
        .split(';')[0] ?? '';
    const state = new URL(url).searchParams.get('state') ?? '';
    const back = `integrations/oauth/callback/slack?code=c&state=${state}`;

    await http(seat.member, 'get', back)
      .set('cookie', cookie)
      .expect(302)
      .expect('location', '/?slack=failed');
    await http(seat.owner, 'get', back)
      .set('cookie', cookie)
      .expect(302)
      .expect('location', `/${team}?slack=connected`);

    const connected = await eventually(async () => {
      const now = await read();

      return now.agents.length === 2 &&
        now.agents.every((each) => each.status === 'ready')
        ? now
        : null;
    });

    expect(connected).toMatchObject({ status: 'connected', account: 'Acme' });
    expect(slack.called('apps.manifest.create')).toHaveLength(2);
    expect((await appOf(juno))?.botToken).not.toContain('xoxb');
  });

  it('renames the app with its agent', async () => {
    await http(seat.member, 'patch', `agents/${rowan}`, {
      name: 'Birch',
    }).expect(200);

    const call = await eventually(async () =>
      slack.lastCalled('apps.manifest.update'),
    );

    expect(call.form['manifest']).toContain('"display_name":"Birch"');
  });

  it('gives the app the new avatar of its agent', async () => {
    await http(seat.member, 'patch', `agents/${rowan}`, {
      avatar: { shape: 'clover', color: 'teal' },
    }).expect(200);

    await eventually(
      async () => (await appOf(rowan))?.picture === 'clover-teal',
    );
    expect(slack.lastCalled('apps.icon.set')).toMatchObject({
      authorization: 'Bearer xoxp-manager',
      form: { file: 'clover-teal.png' },
    });
  });

  it('has a picture for every avatar that an agent can have', async () => {
    const calling = app.get<SlackPlatformPort>(SLACK_PLATFORM);
    const before = slack.called('apps.icon.set').length;

    for (const shape of AGENT_SHAPES) {
      for (const color of AGENT_COLORS) {
        await calling.setPicture(
          AccessToken.of('xoxp-manager'),
          SlackAppId.of('A1APP'),
          SlackAppPicture.of({ shape, color }),
        );
      }
    }

    expect(slack.called('apps.icon.set')).toHaveLength(
      before + AGENT_SHAPES.length * AGENT_COLORS.length,
    );
  });

  it('answers the check of Slack, and refuses what Slack did not sign', async () => {
    const asked = await served(app)
      .post('/api/webhooks/slackagents')
      .send({ type: 'url_verification', challenge: 'abc123', token: 't' })
      .expect(200);

    expect(asked.text).toBe('abc123');
    expect(
      (await delivered(juno, { type: 'app_mention' }, { secret: 'a-guess' }))
        .status,
    ).toBe(401);
  });

  it('opens a thread with the agent that is tagged, and goes on without a tag', async () => {
    const bot = (await appOf(juno))?.botUserId ?? '';

    slack.answers.set('conversations.replies', {
      ok: true,
      messages: [{ ts: '1700.1', user: 'U9', text: 'Retries fail' }],
    });
    expect(
      (
        await delivered(juno, {
          type: 'app_mention',
          user: 'U1',
          text: `<@${bot}> why?`,
          channel: 'C1',
          ts: '1700.2',
          thread_ts: '1700.1',
        })
      ).status,
    ).toBe(204);

    const chat = await eventually(async () => (await threads())[0]);

    expect(chat.agentId).toBe(juno);
    expect(chat.startedById).toBe(seat.member);

    const first = (await messagesOf(chat.id))[0]?.body ?? '';

    expect(first).toContain('@Juno why?');
    expect(first).toContain('member: Retries fail');

    const reply = {
      type: 'message',
      user: 'U1',
      text: 'And on Sundays?',
      channel: 'C1',
      ts: '1700.3',
      thread_ts: '1700.1',
    };

    await delivered(rowan, reply);
    await delivered(juno, reply);
    await eventually(async () => (await messagesOf(chat.id)).length > 1);

    const said = (await messagesOf(chat.id)).filter(
      (each) => each.body === 'And on Sundays?',
    );

    expect(said).toHaveLength(1);
    expect(await threads()).toHaveLength(1);
  });

  it('writes in the thread as the agent, and tells a refusal only to who asked', async () => {
    const notices = app.get<ChannelNoticesPort>(CHANNEL_NOTICES, {
      strict: false,
    });
    const notice = {
      workspaceId: team,
      teamId: team,
      marks: [
        { kind: 'slack.agent-thread', value: 'C1:1700.1' },
        { kind: 'slack.agent-app', value: juno },
        { kind: 'slack.agent-person', value: 'U1' },
      ],
      body: 'Because of **time zones**.',
      proposals: [],
      chatId: null,
      taskId: null,
      agent: { id: juno, name: 'Juno' },
    };

    await notices.notify(notice, 'chat.replied');
    await notices.notify(notice, 'chat.refused');

    expect(slack.lastCalled('chat.postMessage')).toMatchObject({
      authorization: `Bearer xoxb-${(await appOf(juno))?.appId}`,
      form: {
        channel: 'C1',
        thread_ts: '1700.1',
        markdown_text: 'Because of **time zones**.',
      },
    });
    expect(slack.lastCalled('chat.postEphemeral')?.form['user']).toBe('U1');
  });

  it('asks for a person again once somebody removes the app in Slack', async () => {
    slack.answers.set('auth.test', { ok: false, error: 'token_revoked' });
    await delivered(juno, { type: 'app_uninstalled' });
    await eventually(async () =>
      (await read()).agents.some(
        (each) => each.agentId === juno && each.status === 'waiting',
      ),
    );

    slack.answers.delete('auth.test');

    const tried = await http(
      seat.owner,
      'post',
      `workspaces/${team}/slack/agents/${juno}/install`,
    ).expect(200);

    expect(bodyOf(tried)).toEqual({ installed: true, url: null });
  });

  it('deletes the app with its agent, and all of them with the connection', async () => {
    const { appId } = (await appOf(rowan)) ?? {};

    await http(seat.owner, 'delete', `agents/${rowan}`).expect(204);
    await eventually(async () => !(await appOf(rowan)));
    expect(slack.lastCalled('apps.manifest.delete')?.form['app_id']).toBe(
      appId,
    );

    await http(seat.owner, 'delete', `workspaces/${team}/slack`).expect(204);
    await eventually(async () => (await read()).status === 'not-connected');
    expect((await read()).agents).toEqual([]);
    expect(slack.called('apps.manifest.delete')).toHaveLength(2);
  });
});
