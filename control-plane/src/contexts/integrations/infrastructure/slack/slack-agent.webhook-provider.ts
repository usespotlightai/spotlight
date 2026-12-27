import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  SLACK_AGENT_APP_MARK,
  SLACK_AGENT_PERSON_MARK,
  SLACK_AGENT_THREAD_MARK,
} from '@integrations/application/contracts/slack-marks.contract';
import type {
  SlackPerson,
  SlackPlatformPort,
} from '@integrations/application/ports/slack-platform.port';
import type {
  Delivered,
  HappeningDeclaration,
  UnverifiedDelivery,
  WebhookHeaders,
  WebhookProviderPort,
  WebhookReading,
} from '@integrations/application/ports/webhook-provider.port';
import type { AgentSlackApp } from '@integrations/domain/aggregates/agent-slack-app.aggregate';
import type { AgentSlackAppRepository } from '@integrations/domain/repositories/agent-slack-app.repository';
import { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import type { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import {
  mentionedIn,
  slackText,
} from '@integrations/infrastructure/slack/slack-text';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  Happened,
  InboundAttachment,
} from '@work/application/contracts/happenings.contract';
import type { HappeningReactionsPort } from '@work/application/ports/happening-reactions.port';
import { z } from 'zod';

export const SLACK_AGENT_PROVIDER = 'slackagents';

const FRESH_SECONDS = 5 * 60;

const MOST_VALUES = 20_000;

const NAMES_READ = 10;

const CHALLENGE = /^[\w-]{1,200}$/;

const verificationSchema = z.object({
  type: z.literal('url_verification'),
  challenge: z.string().regex(CHALLENGE),
});

const fileSchema = z.object({
  name: z.string().nullish(),
  mimetype: z.string().nullish(),
  size: z.number().nullish(),
  url_private_download: z.string().nullish(),
});

const eventSchema = z.object({
  type: z.string(),
  subtype: z.string().nullish(),
  user: z.string().nullish(),
  bot_id: z.string().nullish(),
  text: z.string().nullish(),
  channel: z.string().nullish(),
  ts: z.string().nullish(),
  thread_ts: z.string().nullish(),
  files: z.array(fileSchema).nullish(),
});

const callbackSchema = z.object({
  type: z.literal('event_callback'),
  api_app_id: z.string(),
  team_id: z.string().nullish(),
  event_id: z.string().min(1),
  event: eventSchema,
});

type Callback = z.infer<typeof callbackSchema>;

interface Said {
  readonly app: AgentSlackApp;
  readonly bot: SlackBot;
  readonly user: string;
  readonly channel: string;
  readonly ts: string;
  // Null for the first message, which starts the thread.
  readonly thread: string | null;
  readonly text: string;
  readonly files: readonly z.infer<typeof fileSchema>[];
}

const NOTHING: WebhookReading = { happenings: [], unread: 0, unanswered: [] };

// A message with files has a subtype. The others are edits, deletions and what Slack says itself.
const SPOKEN_AS: ReadonlySet<string> = new Set([
  'file_share',
  'thread_broadcast',
]);

const headed = (headers: WebhookHeaders, name: string): string | null => {
  const found = headers[name];

  return (Array.isArray(found) ? found[0] : found) ?? null;
};

/** Hears what the Slack apps of agents hear. One address serves them all, and the secret of the app that a delivery names proves it. */
export class SlackAgentWebhookProvider implements WebhookProviderPort {
  readonly key = SLACK_AGENT_PROVIDER;

  readonly happenings: readonly HappeningDeclaration[] = [];

  constructor(
    private readonly apps: AgentSlackAppRepository,
    private readonly slack: SlackPlatformPort,
    private readonly chats: Pick<HappeningReactionsPort, 'hasChatAt'>,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async verifies(delivery: UnverifiedDelivery): Promise<boolean> {
    const { raw, headers } = delivery;

    if (raw === null || delivery.hasMoreValuesThan(MOST_VALUES)) {
      return false;
    }

    const body = delivery.read();

    // Slack asks this while it creates an app, before anybody has its secret. The answer tells nothing.
    if (verificationSchema.safeParse(body).success) {
      return true;
    }

    const app = await this.appOf(body);
    const at = headed(headers, 'x-slack-request-timestamp');
    const signature = headed(headers, 'x-slack-signature');

    if (!app?.credentials || !nonEmpty(at) || !nonEmpty(signature)) {
      return false;
    }

    const age = this.clock.now().getTime() / 1000 - Number(at);

    if (!(Math.abs(age) <= FRESH_SECONDS)) {
      return false;
    }

    const wanted = Buffer.from(
      `v0=${createHmac('sha256', app.credentials.signingSecret.value)
        .update(`v0:${at}:`)
        .update(raw)
        .digest('hex')}`,
    );
    const received = Buffer.from(signature);

    return (
      wanted.length === received.length && timingSafeEqual(wanted, received)
    );
  }

  answer({ body }: Delivered): string | null {
    const asked = verificationSchema.safeParse(body);

    return asked.success ? asked.data.challenge : null;
  }

  delivery({ body }: Delivered): string {
    return callbackSchema.parse(body).event_id;
  }

  async routes({ body }: Delivered): Promise<WorkspaceId | null> {
    return (await this.appOf(body))?.workspaceId ?? null;
  }

  // An app hears all that people write in its channels. What starts a thread without a tag is for people only.
  ignores({ body }: Delivered): boolean {
    const event = callbackSchema.safeParse(body).data?.event;

    return event?.type === 'message' && !nonEmpty(event.thread_ts);
  }

  // Slack can tell late of a removal, after somebody installed the app again, so it is asked whether that is still so.
  async received({ body }: Delivered): Promise<void> {
    const type = callbackSchema.safeParse(body).data?.event.type;

    if (type !== 'app_uninstalled' && type !== 'tokens_revoked') {
      return;
    }

    const app = await this.appOf(body);

    if (app?.bot && !(await this.slack.isInstalled(app.bot))) {
      await this.apps.save(app.removedAtSlack(this.clock.now()));
    }
  }

  async read({ body }: Delivered): Promise<WebhookReading> {
    const callback = callbackSchema.safeParse(body).data;
    const app = callback ? await this.appOf(body) : null;
    const said = callback && app ? this.saidIn(callback, app) : null;

    if (!said || !callback) {
      return NOTHING;
    }

    const { workspaceId } = said.app;
    const bots = await this.botsIn(workspaceId);
    const mentioned = mentionedIn(said.text);
    const asks = callback.event.type === 'app_mention';

    // Each app that a message mentions hears it as a mention too.
    if (
      !asks &&
      (said.thread === null || mentioned.some((each) => bots.has(each)))
    ) {
      return NOTHING;
    }

    // People's own threads are none of Spotlight's business, and asking Slack who writes there costs a call each time.
    if (
      !asks &&
      !(await this.chats.hasChatAt(workspaceId, this.threadOf(said)))
    ) {
      return NOTHING;
    }

    const speaker = await this.slack.person(
      said.bot,
      said.app.slackTeamId,
      said.user,
    );

    return speaker
      ? {
          ...NOTHING,
          happenings: [
            asks
              ? await this.asked(said, speaker, bots)
              : this.replied(said, speaker, bots),
          ],
        }
      : NOTHING;
  }

  private saidIn({ event }: Callback, app: AgentSlackApp): Said | null {
    const { user, channel, ts, subtype } = event;
    const isMessage = event.type === 'app_mention' || event.type === 'message';

    if (
      !isMessage ||
      !app.bot ||
      !nonEmpty(user) ||
      !nonEmpty(channel) ||
      !nonEmpty(ts) ||
      nonEmpty(event.bot_id) ||
      user === app.bot.userId ||
      (nonEmpty(subtype) && !SPOKEN_AS.has(subtype))
    ) {
      return null;
    }

    return {
      app,
      bot: app.bot,
      user,
      channel,
      ts,
      thread: nonEmpty(event.thread_ts) ? event.thread_ts : null,
      text: event.text ?? '',
      files: event.files ?? [],
    };
  }

  private async asked(
    said: Said,
    speaker: SlackPerson,
    bots: ReadonlyMap<string, string>,
  ): Promise<Happened> {
    return {
      ...this.happened('asked', said, speaker, bots),
      chat: {
        email: speaker.email,
        harness: null,
        agentId: said.app.agentId.value,
        surroundings: await this.before(said, bots),
        marks: [
          { ...this.threadOf(said), finds: true },
          {
            kind: SLACK_AGENT_APP_MARK,
            value: said.app.agentId.value,
            finds: false,
          },
          { ...this.personOf(said), finds: false },
        ],
      },
    };
  }

  private replied(
    said: Said,
    speaker: SlackPerson,
    bots: ReadonlyMap<string, string>,
  ): Happened {
    return {
      ...this.happened('replied', said, speaker, bots),
      continuesChat: true,
      heardBy: {
        agentId: said.app.agentId.value,
        speaker: this.personOf(said),
      },
    };
  }

  private happened(
    what: 'asked' | 'replied',
    said: Said,
    speaker: SlackPerson,
    bots: ReadonlyMap<string, string>,
  ): Happened {
    return {
      happening: `slack.agent.${what}`,
      summary: 'Somebody wrote to an agent in Slack',
      answers: true,
      state: 'raised',
      correlationKeys: { branch: null, marks: [this.threadOf(said)] },
      message: { body: slackText(said.text, bots) },
      authorEmail: speaker.email,
      ourOwn: false,
      opens: null,
      attachments: said.files.flatMap((each) =>
        this.attachment(said.bot, each),
      ),
    };
  }

  private attachment(
    bot: SlackBot,
    file: z.infer<typeof fileSchema>,
  ): readonly InboundAttachment[] {
    const url = file.url_private_download;

    return nonEmpty(url)
      ? [
          {
            name: file.name ?? 'file',
            contentType: file.mimetype ?? null,
            size: file.size ?? null,
            fetch: () => this.slack.file(bot, url),
          },
        ]
      : [];
  }

  private threadOf({ channel, thread, ts }: Said) {
    return {
      kind: SLACK_AGENT_THREAD_MARK,
      value: `${channel}:${thread ?? ts}`,
    };
  }

  private personOf({ user }: Said) {
    return { kind: SLACK_AGENT_PERSON_MARK, value: user };
  }

  // What the thread says before the message. An agent can answer without it, so a refusal of Slack stops nothing.
  private async before(
    said: Said,
    bots: ReadonlyMap<string, string>,
  ): Promise<string | null> {
    const { thread, channel, bot, app } = said;

    if (thread === null) {
      return null;
    }

    try {
      const messages = (
        await this.slack.thread(bot, { channel, thread })
      ).filter((each) => Number(each.at) < Number(said.ts));
      const names = new Map(bots);

      const people = new Set(
        messages.flatMap((each) => (each.author === null ? [] : [each.author])),
      );

      for (const each of [...people]
        .filter((author) => !names.has(author))
        .slice(0, NAMES_READ)) {
        const person = await this.slack.person(bot, app.slackTeamId, each);

        if (person) {
          names.set(each, person.name);
        }
      }

      return messages
        .map(
          (each) =>
            `${names.get(each.author ?? '') ?? 'Somebody'}: ${slackText(each.text, names)}`,
        )
        .join('\n');
    } catch (error) {
      this.logger.warn(
        { err: error, agentId: app.agentId.value },
        'Could not read the Slack thread in which an agent is asked',
      );

      return null;
    }
  }

  private async botsIn(
    workspaceId: WorkspaceId,
  ): Promise<ReadonlyMap<string, string>> {
    return new Map(
      (await this.apps.ofWorkspace(workspaceId)).flatMap((each) =>
        each.bot ? [[each.bot.userId, each.name] as const] : [],
      ),
    );
  }

  private async appOf(body: unknown): Promise<AgentSlackApp | null> {
    const callback = callbackSchema.safeParse(body).data;

    if (!callback) {
      return null;
    }

    try {
      return await this.apps.withAppId(SlackAppId.of(callback.api_app_id));
    } catch (error) {
      if (error instanceof InvalidIdentifierError) {
        return null;
      }

      throw error;
    }
  }
}
