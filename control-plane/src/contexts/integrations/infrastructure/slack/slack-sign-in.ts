import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type { OAuth2NoncesPort } from '@integrations/application/ports/oauth2-nonces.port';
import type {
  SlackAppGrant,
  SlackIntent,
  SlackManagerGrant,
  SlackSignInPort,
  SlackSignInStart,
} from '@integrations/application/ports/slack-sign-in.port';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import type { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import { fieldOf } from '@platform/json/field-of';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { z } from 'zod';

type Fetch = typeof globalThis.fetch;

export interface SlackManagerApp {
  readonly id: string;
  readonly secret: string;
}

const LIVES_MS = 10 * 60 * 1000;

const ANSWERS_WITHIN_MS = 15_000;

const AUTHORIZE = 'https://slack.com/oauth/v2/authorize';

const ACCESS = 'https://slack.com/api/oauth.v2.access';

const MANAGES = [
  'app_configurations:read',
  'app_configurations:write',
  'managed_apps:install',
] as const;

const payloadSchema = z.object({
  workspaceId: z.string().min(1),
  by: z.string().min(1),
  agentId: z.string().min(1).nullable(),
  nonce: z.string().min(1),
  exp: z.number(),
});

const textAt = (from: unknown, ...path: readonly string[]): string | null => {
  const found = path.reduce<unknown>((held, name) => fieldOf(held, name), from);

  return typeof found === 'string' && found !== '' ? found : null;
};

export class SlackSignIn implements SlackSignInPort {
  constructor(
    private readonly manager: SlackManagerApp | null,
    private readonly callback: string,
    private readonly secret: string,
    private readonly nonces: OAuth2NoncesPort,
    private readonly clock: ClockPort,
    private readonly fetch: Fetch,
  ) {}

  get available(): boolean {
    return this.manager !== null;
  }

  toConnect(intent: Omit<SlackIntent, 'agentId'>): SlackSignInStart {
    const url = new URL(AUTHORIZE);
    url.searchParams.set('client_id', this.manager?.id ?? '');
    url.searchParams.set('user_scope', MANAGES.join(','));

    return this.started({ ...intent, agentId: null }, url);
  }

  toInstall(intent: SlackIntent, installUrl: string): SlackSignInStart {
    return this.started(intent, new URL(installUrl));
  }

  async returned(input: {
    readonly state: string;
    readonly nonce: string;
    readonly viewer: UserId;
  }): Promise<SlackIntent | null> {
    const payload = this.opened(input.state);

    if (
      !payload ||
      payload.nonce !== input.nonce ||
      payload.by !== input.viewer.value ||
      payload.exp < this.clock.now().getTime() ||
      !(await this.nonces.spend(
        payload.nonce,
        new Date(payload.exp),
        this.clock.now(),
      ))
    ) {
      return null;
    }

    return {
      workspaceId: WorkspaceId.of(payload.workspaceId),
      by: UserId.of(payload.by),
      agentId: payload.agentId === null ? null : AgentId.of(payload.agentId),
    };
  }

  async connected(code: string): Promise<SlackManagerGrant | null> {
    const answer = this.manager ? await this.given(code, this.manager) : null;
    const token = textAt(answer, 'authed_user', 'access_token');
    const slackTeamId = textAt(answer, 'team', 'id');

    return token === null || slackTeamId === null
      ? null
      : {
          token: AccessToken.of(token),
          slackTeamId,
          slackTeamName: textAt(answer, 'team', 'name') ?? slackTeamId,
        };
  }

  async installed(
    code: string,
    credentials: SlackAppCredentials,
  ): Promise<SlackAppGrant | null> {
    const answer = await this.given(code, {
      id: credentials.clientId.value,
      secret: credentials.clientSecret.value,
    });
    const token = textAt(answer, 'access_token');
    const userId = textAt(answer, 'bot_user_id');
    const appId = textAt(answer, 'app_id');
    const slackTeamId = textAt(answer, 'team', 'id');

    return token === null ||
      userId === null ||
      appId === null ||
      slackTeamId === null
      ? null
      : {
          appId,
          slackTeamId,
          bot: SlackBot.of({ userId, token: AccessToken.of(token) }),
        };
  }

  private started(intent: SlackIntent, url: URL): SlackSignInStart {
    const nonce = randomBytes(24).toString('base64url');
    const exp = this.clock.now().getTime() + LIVES_MS;
    const body = Buffer.from(
      JSON.stringify({
        workspaceId: intent.workspaceId.value,
        by: intent.by.value,
        agentId: intent.agentId?.value ?? null,
        nonce,
        exp,
      } satisfies z.infer<typeof payloadSchema>),
    ).toString('base64url');

    url.searchParams.set('redirect_uri', this.callback);
    url.searchParams.set('state', `${body}.${this.mac(body)}`);

    return { url: url.href, nonce, expiresAt: new Date(exp) };
  }

  private opened(state: string): z.infer<typeof payloadSchema> | null {
    const [body, mac] = state.split('.');

    if (!nonEmpty(body) || !nonEmpty(mac)) {
      return null;
    }

    const wanted = Buffer.from(this.mac(body));
    const received = Buffer.from(mac);

    if (
      wanted.length !== received.length ||
      !timingSafeEqual(wanted, received)
    ) {
      return null;
    }

    const read = payloadSchema.safeParse(
      JSON.parse(Buffer.from(body, 'base64url').toString('utf8')),
    );

    return read.success ? read.data : null;
  }

  // Not the state of another sign-in, which the same secret signs.
  private mac(body: string): string {
    return createHmac('sha256', this.secret)
      .update(`slack:${body}`)
      .digest('base64url');
  }

  private async given(code: string, client: SlackManagerApp): Promise<unknown> {
    const reply = await this.fetch(ACCESS, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(
          `${client.id}:${client.secret}`,
        ).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        code,
        grant_type: 'authorization_code',
        redirect_uri: this.callback,
      }).toString(),
      signal: AbortSignal.timeout(ANSWERS_WITHIN_MS),
      redirect: 'manual',
    });
    const answer: unknown = await reply.json().catch(() => null);

    return reply.ok && fieldOf(answer, 'ok') === true ? answer : null;
  }
}
