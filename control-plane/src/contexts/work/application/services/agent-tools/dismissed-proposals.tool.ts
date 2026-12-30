import type { JsonValue } from '@shared-kernel/domain/json-value';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { ChatToolDeclaration } from '@work/application/ports/chat-tool-extensions.port';
import type { DismissedProposalReaderPort } from '@work/application/ports/dismissed-proposal-reader.port';
import { excerptOf } from '@work/application/rendering/excerpt';
import {
  AgentTool,
  type AgentToolContext,
} from '@work/application/services/agent-tools/agent-tool';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';

const AT_MOST = 50;

const EXCERPT_LENGTH = 300;

export class DismissedProposalsTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'dismissed-proposals',
    description:
      'List the task proposals that people of your team turned down, with the reason when they gave one. Newest first.',
    readOnly: true,
    inputs: [],
  };

  constructor(
    private readonly chats: Pick<ChatRepository, 'find'>,
    private readonly dismissed: DismissedProposalReaderPort,
  ) {
    super();
  }

  protected async use({
    chatId,
    teamId,
  }: AgentToolContext): Promise<JsonValue> {
    const chat = await this.chats.find(ChatId.of(chatId));
    const found = await this.dismissed.ofTeam(
      TeamId.of(teamId),
      chat?.findsFromElsewhereUntil ?? null,
      AT_MOST,
    );

    return {
      proposals: found.map((each) => ({
        title: each.title,
        description: excerptOf(each.description, EXCERPT_LENGTH),
        dismissedAt: each.dismissedAt.toISOString(),
        because: each.because,
      })),
    };
  }
}
