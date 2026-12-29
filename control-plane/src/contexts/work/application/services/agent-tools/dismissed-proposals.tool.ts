import type { JsonValue } from '@shared-kernel/domain/json-value';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { ChatToolDeclaration } from '@work/application/ports/chat-tool-extensions.port';
import type { DismissedProposalReaderPort } from '@work/application/ports/dismissed-proposal-reader.port';
import { excerptOf } from '@work/application/rendering/excerpt';
import {
  AgentTool,
  type AgentToolContext,
} from '@work/application/services/agent-tools/agent-tool';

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

  constructor(private readonly dismissed: DismissedProposalReaderPort) {
    super();
  }

  protected async use({ teamId }: AgentToolContext): Promise<JsonValue> {
    const found = await this.dismissed.ofTeam(TeamId.of(teamId), AT_MOST);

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
