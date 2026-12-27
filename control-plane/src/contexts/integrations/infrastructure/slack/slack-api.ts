import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type {
  SlackInstall,
  SlackMessage,
  SlackPerson,
  SlackPlatformPort,
} from '@integrations/application/ports/slack-platform.port';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ClientSecret } from '@integrations/domain/value-objects/client-secret.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import type { SlackAppPicture } from '@integrations/domain/value-objects/slack-app-picture.vo';
import { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import {
  cappedReply,
  MAX_FILE_BYTES,
} from '@integrations/infrastructure/outbound/capped-body';
import {
  type SlackAddresses,
  slackManifest,
} from '@integrations/infrastructure/slack/slack-manifest';
import { fieldOf } from '@platform/json/field-of';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

type Fetch = typeof globalThis.fetch;

type Place = { readonly channel: string; readonly thread: string };

const API = 'https://slack.com/api';

const FILES = 'files.slack.com';

// One for each shape and color. web/scripts/draw-slack-pictures.mjs draws them.
const PICTURES = join(__dirname, 'agent-pictures');

const ANSWERS_WITHIN_MS = 15_000;

const ANSWERED = 200;

const TOO_MANY = 429;

const THREAD_READ = 50;

// Slack gives the oldest first, so the latest are on the last page.
const THREAD_PAGE = 200;

const THREAD_PAGES = 20;

const WAITS_SECONDS = 30;

const GONE: ReadonlySet<string> = new Set(['app_not_found', 'invalid_app_id']);

// Slack answers each of these until somebody changes something there, so trying again helps nobody.
const LASTING: ReadonlySet<string> = new Set([
  'access_denied',
  'account_inactive',
  'app_not_eligible',
  'app_not_owned_by_manager_app',
  'channel_not_found',
  'invalid_auth',
  'is_archived',
  'missing_scope',
  'no_permission',
  'not_authed',
  'not_in_channel',
  'restricted_action',
  'token_expired',
  'token_revoked',
]);

// Only for a picture, which an app can do without. An app that Slack does not delete now is tried again.
const LASTING_FOR_PICTURES: ReadonlySet<string> = new Set([
  ...LASTING,
  'app_edit_disabled',
  'enterprise_is_restricted',
  'error_bad_format',
  'invalid_app',
  'invalid_app_id',
  'invalid_icon_size',
  'not_allowed_token_type',
  'team_access_not_granted',
  'two_factor_setup_required',
]);

// Slack stopped in the middle, so the call may have worked.
const UNSURE: ReadonlySet<string> = new Set([
  'fatal_error',
  'internal_error',
  'request_timeout',
]);

const LIMITED: ReadonlySet<string> = new Set(['ratelimited', 'rate_limited']);

const NOT_INSTALLED: ReadonlySet<string> = new Set([
  'account_inactive',
  'invalid_auth',
  'not_authed',
  'token_expired',
  'token_revoked',
]);

const NEEDS_PERSON: ReadonlySet<string> = new Set([
  'admin_approval_required',
  'app_approval_request_denied',
  'app_approval_request_eligible',
  'app_approval_request_pending',
  'installation_denied',
]);

const textOf = (from: unknown, ...path: readonly string[]): string | null => {
  const found = path.reduce<unknown>((held, name) => fieldOf(held, name), from);

  return typeof found === 'string' && found !== '' ? found : null;
};

const needed = (
  method: string,
  from: unknown,
  ...path: readonly string[]
): string => {
  const found = textOf(from, ...path);

  if (found === null) {
    throw new UpstreamError(
      `calling ${method} at Slack`,
      `answered without ${path.join('.')}`,
    );
  }

  return found;
};

// Only Slack itself may ask a person to install an app.
const atSlack = (address: string | null): string | null => {
  if (address === null || !URL.canParse(address)) {
    return null;
  }

  const { protocol, hostname } = new URL(address);

  return protocol === 'https:' &&
    (hostname === 'slack.com' || hostname.endsWith('.slack.com'))
    ? address
    : null;
};

const messagesIn = (answer: unknown): readonly SlackMessage[] => {
  const messages: unknown = fieldOf(answer, 'messages');

  return (Array.isArray(messages) ? messages : []).flatMap((each: unknown) => {
    const at = textOf(each, 'ts');

    return at === null
      ? []
      : [
          {
            at,
            author: textOf(each, 'user'),
            text: textOf(each, 'text') ?? '',
          },
        ];
  });
};

export class SlackApi implements SlackPlatformPort {
  constructor(
    private readonly addresses: SlackAddresses,
    private readonly fetch: Fetch,
    private readonly clock: ClockPort,
  ) {}

  async createApp(
    token: AccessToken,
    name: string,
  ): Promise<SlackAppCredentials> {
    const method = 'apps.manifest.create';
    const made = await this.asked(token, method, {
      manifest: JSON.stringify(slackManifest(name, this.addresses)),
    });

    return SlackAppCredentials.of({
      appId: SlackAppId.of(needed(method, made, 'app_id')),
      clientId: OAuth2ClientId.of(
        needed(method, made, 'credentials', 'client_id'),
      ),
      clientSecret: ClientSecret.of(
        needed(method, made, 'credentials', 'client_secret'),
      ),
      signingSecret: ClientSecret.of(
        needed(method, made, 'credentials', 'signing_secret'),
      ),
    });
  }

  async renameApp(
    token: AccessToken,
    appId: SlackAppId,
    name: string,
  ): Promise<void> {
    await this.asked(token, 'apps.manifest.update', {
      app_id: appId.value,
      manifest: JSON.stringify(slackManifest(name, this.addresses)),
    });
  }

  async setPicture(
    token: AccessToken,
    appId: SlackAppId,
    picture: SlackAppPicture,
  ): Promise<void> {
    const method = 'apps.icon.set';
    const name = `${picture.value}.png`;
    const form = new FormData();

    form.set('app_id', appId.value);
    form.set(
      'file',
      new Blob([await readFile(join(PICTURES, name))], { type: 'image/png' }),
      name,
    );

    const answer = await this.sent(token, method, form);

    if (fieldOf(answer, 'ok') !== true) {
      throw this.refused(method, textOf(answer, 'error'), LASTING_FOR_PICTURES);
    }
  }

  async deleteApp(token: AccessToken, appId: SlackAppId): Promise<void> {
    const method = 'apps.manifest.delete';
    const answer = await this.called(token, method, { app_id: appId.value });
    const error = textOf(answer, 'error');

    if (fieldOf(answer, 'ok') !== true && !GONE.has(error ?? '')) {
      throw this.refused(method, error);
    }
  }

  async install(token: AccessToken, appId: SlackAppId): Promise<SlackInstall> {
    const method = 'apps.managedInstall';
    const answer = await this.called(token, method, {
      app_id: appId.value,
      request_approval: 'true',
    });
    const installUrl = atSlack(textOf(answer, 'oauth_authorize_url'));

    if (fieldOf(answer, 'ok') !== true) {
      const error = textOf(answer, 'error');

      if (installUrl !== null || NEEDS_PERSON.has(error ?? '')) {
        return { kind: 'needs-person', installUrl };
      }

      throw this.refused(method, error);
    }

    const bot = AccessToken.of(
      needed(method, answer, 'api_access_tokens', 'bot_access_token'),
    );
    const itself = await this.asked(bot, 'auth.test', {});

    return {
      kind: 'installed',
      bot: SlackBot.of({
        userId: needed('auth.test', itself, 'user_id'),
        token: bot,
      }),
    };
  }

  async isInstalled(bot: SlackBot): Promise<boolean> {
    const method = 'auth.test';
    const answer = await this.called(bot.token, method, {});
    const error = textOf(answer, 'error');

    if (fieldOf(answer, 'ok') === true) {
      return true;
    }

    if (NOT_INSTALLED.has(error ?? '')) {
      return false;
    }

    throw this.refused(method, error);
  }

  async person(
    bot: SlackBot,
    slackTeamId: string,
    userId: string,
  ): Promise<SlackPerson | null> {
    const found = await this.asked(bot.token, 'users.info', { user: userId });
    const user = fieldOf(found, 'user');

    if (fieldOf(user, 'is_bot') === true) {
      return null;
    }

    const teams = fieldOf(fieldOf(user, 'enterprise_user'), 'teams');
    const belongs =
      fieldOf(user, 'is_stranger') !== true &&
      (textOf(user, 'team_id') === slackTeamId ||
        (Array.isArray(teams) && teams.includes(slackTeamId)));

    return {
      name:
        textOf(user, 'profile', 'display_name') ??
        textOf(user, 'profile', 'real_name') ??
        textOf(user, 'name') ??
        userId,
      email: belongs ? textOf(user, 'profile', 'email') : null,
    };
  }

  async thread(
    bot: SlackBot,
    { channel, thread }: Place,
  ): Promise<readonly SlackMessage[]> {
    let latest: readonly SlackMessage[] = [];
    let cursor: string | null = null;

    for (let page = 0; page < THREAD_PAGES; page += 1) {
      const answer: unknown = await this.asked(
        bot.token,
        'conversations.replies',
        {
          channel,
          ts: thread,
          limit: `${THREAD_PAGE}`,
          ...(cursor !== null && { cursor }),
        },
      );

      latest = [...latest, ...messagesIn(answer)].slice(-THREAD_READ);
      cursor = textOf(answer, 'response_metadata', 'next_cursor');

      if (cursor === null) {
        break;
      }
    }

    return latest;
  }

  async file(bot: SlackBot, url: string): Promise<Uint8Array> {
    if (!URL.canParse(url) || new URL(url).host !== FILES) {
      throw new UpstreamError(
        'reading a file at Slack',
        'its address is not at Slack',
        null,
        false,
      );
    }

    const reply = await this.fetch(url, {
      headers: { authorization: `Bearer ${bot.token.value}` },
      signal: AbortSignal.timeout(ANSWERS_WITHIN_MS),
      redirect: 'manual',
    });

    if (!reply.ok) {
      throw new UpstreamError(
        'reading a file at Slack',
        `answered ${reply.status}`,
        reply.status,
      );
    }

    const within = cappedReply(
      reply,
      MAX_FILE_BYTES,
      () =>
        new UpstreamError(
          'reading a file at Slack',
          'the file is too large',
          null,
          false,
        ),
    );

    return new Uint8Array(await within.arrayBuffer());
  }

  async post(
    bot: SlackBot,
    { channel, thread }: Place,
    markdown: string,
  ): Promise<void> {
    await this.asked(bot.token, 'chat.postMessage', {
      channel,
      thread_ts: thread,
      markdown_text: markdown,
    });
  }

  async whisper(
    bot: SlackBot,
    { channel, thread }: Place,
    userId: string,
    markdown: string,
  ): Promise<void> {
    await this.asked(bot.token, 'chat.postEphemeral', {
      channel,
      thread_ts: thread,
      user: userId,
      markdown_text: markdown,
    });
  }

  async setStatus(
    bot: SlackBot,
    { channel, thread }: Place,
    status: string,
  ): Promise<void> {
    await this.asked(bot.token, 'assistant.threads.setStatus', {
      channel_id: channel,
      thread_ts: thread,
      status,
    });
  }

  private async asked(
    token: AccessToken,
    method: string,
    form: Readonly<Record<string, string>>,
  ): Promise<unknown> {
    const answer = await this.called(token, method, form);

    if (fieldOf(answer, 'ok') !== true) {
      throw this.refused(method, textOf(answer, 'error'));
    }

    return answer;
  }

  // The status says whether Slack did it: none where nobody can tell.
  private refused(
    method: string,
    error: string | null,
    lasting = LASTING,
  ): UpstreamError {
    if (error !== null && LIMITED.has(error)) {
      return this.limited(method, null);
    }

    return new UpstreamError(
      `calling ${method} at Slack`,
      error ?? 'answered with no reason',
      error === null || UNSURE.has(error) ? null : ANSWERED,
      !lasting.has(error ?? ''),
    );
  }

  private limited(method: string, after: string | null): UpstreamLimitError {
    const seconds = nonEmpty(after) ? Number(after) : WAITS_SECONDS;

    return new UpstreamLimitError(
      `calling ${method} at Slack`,
      new Date(
        this.clock.now().getTime() +
          (Number.isFinite(seconds) ? seconds : WAITS_SECONDS) * 1000,
      ),
      TOO_MANY,
    );
  }

  private async called(
    token: AccessToken,
    method: string,
    form: Readonly<Record<string, string>>,
  ): Promise<unknown> {
    return this.sent(token, method, new URLSearchParams(form));
  }

  // The body says itself what type it has.
  private async sent(
    token: AccessToken,
    method: string,
    body: URLSearchParams | FormData,
  ): Promise<unknown> {
    const reply = await this.fetch(`${API}/${method}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token.value}` },
      body,
      signal: AbortSignal.timeout(ANSWERS_WITHIN_MS),
      redirect: 'manual',
    });

    if (reply.status === TOO_MANY) {
      throw this.limited(method, reply.headers.get('retry-after'));
    }

    if (!reply.ok) {
      throw new UpstreamError(
        `calling ${method} at Slack`,
        `answered ${reply.status}`,
        reply.status,
      );
    }

    return reply.json().catch(() => null);
  }
}
