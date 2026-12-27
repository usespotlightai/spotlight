import {
  SLACK_AGENT_APP_MARK,
  SLACK_AGENT_PERSON_MARK,
  SLACK_AGENT_THREAD_MARK,
} from '@integrations/application/contracts/slack-marks.contract';
import type { InboxLinksPort } from '@integrations/application/ports/inbox-links.port';
import type { SlackPlatformPort } from '@integrations/application/ports/slack-platform.port';
import type { AgentSlackAppRepository } from '@integrations/domain/repositories/agent-slack-app.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { startOf } from '@shared-kernel/domain/cut';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { BindableChatEvent } from '@work/application/contracts/bindable-chat-events.contract';

// Slack takes 12,000 characters, of which the name and the link need some.
const LONGEST = 11_500;

interface SaidInSlack {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly marks: Readonly<Record<string, string>>;
  readonly agent: { readonly id: string; readonly name: string } | null;
  readonly body: string;
  readonly chatId: string | null;
}

/** Writes what an agent says in the Slack thread where somebody tagged its app. */
export class SpeakAsAgent {
  constructor(
    private readonly apps: AgentSlackAppRepository,
    private readonly slack: SlackPlatformPort,
    private readonly links: InboxLinksPort,
    private readonly log: LoggerPort,
  ) {}

  static speaksIn(marks: Readonly<Record<string, string>>): boolean {
    return nonEmpty(marks[SLACK_AGENT_THREAD_MARK]);
  }

  async say(said: SaidInSlack, event: BindableChatEvent): Promise<void> {
    const [channel, thread] = (said.marks[SLACK_AGENT_THREAD_MARK] ?? '').split(
      ':',
    );
    const heardBy = said.marks[SLACK_AGENT_APP_MARK];

    if (!nonEmpty(channel) || !nonEmpty(thread) || !nonEmpty(heardBy)) {
      return;
    }

    const app = await this.apps.of(AgentId.of(heardBy));

    if (!app?.bot || !app.workspaceId.equals(said.workspaceId)) {
      return;
    }

    const place = { channel, thread };

    try {
      if (event === 'chat.run-assigned') {
        await this.slack.setStatus(app.bot, place, 'is working on it…');

        return;
      }

      if (!said.body.trim()) {
        return;
      }

      const text = await this.written(said, app.agentId);
      const person = said.marks[SLACK_AGENT_PERSON_MARK];

      if (event === 'chat.refused' && nonEmpty(person)) {
        await this.slack.whisper(app.bot, place, person, text);
      } else {
        await this.slack.post(app.bot, place, text);
      }
    } catch (error) {
      this.log.warn(
        { err: error, chat: said.chatId, event },
        'Could not write what an agent says in Slack',
      );
    }
  }

  private async written(said: SaidInSlack, app: AgentId): Promise<string> {
    const { agent, body, chatId } = said;
    const cut = body.length > LONGEST;
    const link =
      cut && nonEmpty(chatId)
        ? await this.links.chat(said.workspaceId, said.teamId, chatId)
        : null;

    return [
      // It speaks through the app of another agent.
      agent && agent.id !== app.value ? `**${agent.name}**` : null,
      cut ? `${startOf(body, LONGEST)}…` : body,
      nonEmpty(link) ? `[Open in Spotlight](${link})` : null,
    ]
      .filter(Boolean)
      .join('\n\n');
  }
}
