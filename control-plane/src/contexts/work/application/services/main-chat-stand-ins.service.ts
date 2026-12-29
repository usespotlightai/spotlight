import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { MainChatsPort } from '@work/application/ports/main-chats.port';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { PushedFrom } from '@work/domain/value-objects/pushed-from';
import type { RefUpdate } from '@work/domain/value-objects/ref-update.vo';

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

  /** Where the commit that this update replaces was pushed. Null for each chat that shares its branches with no other. */
  async replacedFrom(
    chat: Standing,
    repository: Repository,
    { branch, replaced }: RefUpdate,
  ): Promise<PushedFrom | null> {
    return chat.scope.actsAsMain && branch && replaced
      ? this.mains.pushedFrom(
          chat.id,
          { main: await this.holderOf(chat), repository, branch },
          replaced,
        )
      : null;
  }

  /**
   * The first of these branches that another run for the same main chat pushed to and may still be working on. When there
   * is none, the run has them all from now on, until it ends.
   */
  async takenBranch(
    chat: Standing,
    runId: RunId,
    repository: Repository,
    updates: readonly RefUpdate[],
  ): Promise<Branch | null> {
    const { scope } = chat;

    return scope.agent && scope.actsAsMain
      ? this.takenFrom(scope.agent, chat, runId, repository, updates)
      : null;
  }

  private takenFrom(
    agent: AgentId,
    { id, teamId }: Standing,
    runId: RunId,
    repository: Repository,
    updates: readonly RefUpdate[],
  ): Promise<Branch | null> {
    return this.transaction.inTransaction(async () => {
      // Keeps the main chat, so that of two runs that push at once, one is first.
      const main = await this.mains.heldMainOf(teamId, agent);

      if (!main) {
        return null;
      }

      const pushed = updates.flatMap(({ branch, to }) =>
        branch ? [{ to: { main, repository, branch }, commit: to }] : [],
      );
      const others = (await this.mains.runsFor(teamId, agent)).filter(
        (each) => !each.equals(runId),
      );
      const taken = firstOf(
        await this.mains.pushedBy(
          others,
          pushed.map(({ to }) => to),
        ),
      );

      if (taken) {
        return taken;
      }

      for (const { to, commit } of pushed) {
        await this.mains.recordPush(runId, to);
        await this.mains.recordCommit(id, to, commit);
      }

      return null;
    });
  }
}
