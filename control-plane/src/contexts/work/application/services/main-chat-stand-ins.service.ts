import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { MainChatsPort } from '@work/application/ports/main-chats.port';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

type Standing = Pick<Chat, 'id' | 'teamId' | 'scope'>;

/** The thread of a question stands in for its agent's main chat: what one of them holds, the other one holds too. */
export class MainChatStandIns {
  constructor(
    private readonly mains: MainChatsPort,
    private readonly transaction: TransactionPort,
  ) {}

  /** The chat that a task is on hold for, and that hears about it, when this chat opens or proposes it. */
  async holderOf({ id, teamId, scope }: Standing): Promise<ChatId> {
    return scope.standsInForMain && scope.agent
      ? ((await this.mains.mainOf(teamId, scope.agent)) ?? id)
      : id;
  }

  /**
   * The first of these branches that another run for the same main chat pushed to and may still be working on. When there
   * is none, the run has them all from now on, until it ends.
   */
  async takenBranch(
    chat: Standing,
    runId: RunId,
    repository: Repository,
    branches: readonly Branch[],
  ): Promise<Branch | null> {
    const { scope } = chat;

    return scope.agent && (scope.isMain || scope.standsInForMain)
      ? this.takenFrom(scope.agent, chat, runId, repository, branches)
      : null;
  }

  private takenFrom(
    agent: AgentId,
    { teamId }: Standing,
    runId: RunId,
    repository: Repository,
    branches: readonly Branch[],
  ): Promise<Branch | null> {
    return this.transaction.inTransaction(async () => {
      // Keeps the main chat, so that of two runs that push at once, one is first.
      const main = await this.mains.heldMainOf(teamId, agent);

      if (!main) {
        return null;
      }

      const others = (await this.mains.runsFor(teamId, agent)).filter(
        (each) => !each.equals(runId),
      );

      for (const branch of branches) {
        for (const other of others) {
          if (await this.mains.hasPushed(other, { main, repository, branch })) {
            return branch;
          }
        }
      }

      for (const branch of branches) {
        await this.mains.recordPush(runId, { main, repository, branch });
      }

      return null;
    });
  }
}
