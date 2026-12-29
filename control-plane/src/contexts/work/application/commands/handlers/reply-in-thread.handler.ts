import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ReplyInThreadCommand } from '@work/application/commands/chat.commands';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { ProcessedEventsPort } from '@work/application/ports/processed-events.port';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import { messageKey } from '@work/application/services/message-key';
import type { NamedAgents } from '@work/application/services/named-agents.service';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { UnknownChatAgentError } from '@work/domain/exceptions/unknown-chat-agent.error';
import { UnknownChatHarnessError } from '@work/domain/exceptions/unknown-chat-harness.error';
import { UnknownChatError } from '@work/domain/exceptions/unknown-chat.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';

export class ReplyInThreadHandler implements CommandHandlerPort<
  ReplyInThreadCommand,
  string
> {
  constructor(
    private readonly access: WorkAccess,
    private readonly chats: ChatRepository,
    private readonly files: FilesLoader,
    private readonly lines: LineMapsPort,
    private readonly dispatch: ChatDispatching,
    private readonly launch: HarnessLaunchPort,
    private readonly agents: AgentsPort,
    private readonly named: NamedAgents,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly processed: ProcessedEventsPort,
  ) {}

  async execute(command: ReplyInThreadCommand): Promise<string> {
    try {
      const by = UserId.of(command.by);
      const agent = await this.agentFor(command, by);
      const from = MessagePosition.of(command.startedFrom);
      const attachments = await this.files.handedOver(
        agent.workspaceId,
        command.attachments,
      );
      const message = {
        body: ChatMessageBody.fromInput(command.body, attachments),
        attachments,
        timeZone: command.timeZone,
      };

      return await this.transaction.inTransaction(async () => {
        // Keeps the main chat, so that two people who reply at once get one thread.
        const main = await this.chats.mainOf(agent.id);

        const about = main && firstOf(main.messagesAt([from]));

        if (!main || !about) {
          throw new UnknownChatError(agent.id.value);
        }

        const at = this.clock.now();
        const open = await this.chats.threadFrom(agent.id, from);

        const repeated =
          command.messageId !== null &&
          !(await this.processed.markProcessed(
            agent.workspaceId,
            messageKey(command.by, command.messageId),
            at,
          ));

        if (repeated && open) {
          return open.id.value;
        }

        const thread = open
          ? open.addMessage({ by, ...message, at })
          : Chat.startThread({
              workspaceId: agent.workspaceId,
              teamId: agent.teamId,
              agent: agent.id,
              startedFrom: from,
              about: about.subject,
              startedBy: by,
              harness: this.harnessOf(agent, main),
              model: agent.harness ? agent.model : null,
              effort: agent.harness ? agent.effort : null,
              repositories: await this.named.repositoriesOf(agent),
              lines: await this.lines.ofTeam(agent.teamId),
              ...message,
              now: at,
              newId: () => this.ids.generate(),
            });
        const taken = thread.wantsFollowUp
          ? await this.dispatch.takenUp(thread)
          : thread;

        await (open ? this.chats.save(taken) : this.chats.add(taken));
        await this.files.takenIn(agent.workspaceId, attachments);

        return taken.id.value;
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async agentFor(
    command: ReplyInThreadCommand,
    by: UserId,
  ): Promise<TeamAgent> {
    const teamId = TeamId.of(command.teamId);
    const agent = await this.agents.find(AgentId.of(command.agentId));
    const opens =
      agent?.teamId.equals(teamId) === true &&
      (await this.access.opensChat(
        { startedBy: null, scope: ChatScope.main(agent.id), teamId },
        by,
      ));

    if (!agent || !opens) {
      throw new UnknownChatAgentError(command.agentId);
    }

    return agent;
  }

  // An agent that its team did not set up yet works with the first harness there is.
  private harnessOf(agent: TeamAgent, main: Chat): HarnessId {
    const chosen = agent.harness ?? main.harness;

    if (chosen) {
      return chosen;
    }

    const first = firstOf(this.launch.catalogue());

    if (!first) {
      throw new UnknownChatHarnessError('');
    }

    return HarnessId.of(first.id);
  }
}
