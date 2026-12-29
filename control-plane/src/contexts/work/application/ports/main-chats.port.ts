import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { CommitSha } from '@work/domain/value-objects/commit-sha.vo';
import type { PushedFrom } from '@work/domain/value-objects/pushed-from';

export const MAIN_CHATS = Symbol('MAIN_CHATS');

export interface BranchOfMain {
  readonly main: ChatId;
  readonly repository: Repository;
  readonly branch: Branch;
}

// Works on the connection of the caller's transaction, so nothing here waits for a second one while it holds a lock.
export interface MainChatsPort {
  mainOf(teamId: TeamId, agentId: AgentId): Promise<ChatId | null>;

  // Keeps it for this transaction.
  heldMainOf(teamId: TeamId, agentId: AgentId): Promise<ChatId | null>;

  // The runs that go on now, or wait to start, in the main chat and in the threads that stand in for it.
  runsFor(teamId: TeamId, agentId: AgentId): Promise<readonly RunId[]>;

  // Those of the branches that one of these runs pushed to, in the same order.
  pushedBy(
    runs: readonly RunId[],
    to: readonly BranchOfMain[],
  ): Promise<readonly Branch[]>;

  // The same run again changes nothing.
  recordPush(runId: RunId, to: BranchOfMain): Promise<void>;

  // Null for a commit that none of these chats pushed to the branch in the last 30 days.
  pushedFrom(
    chat: ChatId,
    to: BranchOfMain,
    commit: CommitSha,
  ): Promise<PushedFrom | null>;

  // Also when a hook or GitHub then refuses the push: such a commit never becomes the head, so no push replaces it.
  recordCommit(
    chat: ChatId,
    to: BranchOfMain,
    commit: CommitSha,
  ): Promise<void>;
}
