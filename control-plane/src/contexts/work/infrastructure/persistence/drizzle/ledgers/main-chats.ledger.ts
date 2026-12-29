import { Injectable } from '@nestjs/common';
import { DrizzleEffects } from '@platform/effects/drizzle-effects';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { Effect } from '@shared-kernel/application/ports/effects.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type {
  BranchOfMain,
  MainChatsPort,
} from '@work/application/ports/main-chats.port';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { CommitSha } from '@work/domain/value-objects/commit-sha.vo';
import type { PushedFrom } from '@work/domain/value-objects/pushed-from';
import { chat } from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { and, eq, isNotNull, or } from 'drizzle-orm';

const placeOf = ({ main, repository, branch }: BranchOfMain): string =>
  `${main.value}:${repository.value.toLowerCase()}:${branch.value}`;

const pushesTo = (to: BranchOfMain): string => `chat-push:${placeOf(to)}`;

const pushOf = (runId: RunId, to: BranchOfMain): Effect => ({
  scope: pushesTo(to),
  key: runId.value,
  request: null,
});

const commitOn = (to: BranchOfMain, commit: CommitSha): Effect => ({
  scope: `chat-commit:${placeOf(to)}`,
  key: commit.value,
  request: null,
});

const commitFrom = (
  from: ChatId,
  to: BranchOfMain,
  commit: CommitSha,
): Effect => ({
  scope: `chat-commit-from:${from.value}:${placeOf(to)}`,
  key: commit.value,
  request: null,
});

const isMainOf = (teamId: TeamId, agentId: AgentId) =>
  and(
    eq(chat.teamId, teamId.value),
    eq(chat.agentId, agentId.value),
    eq(chat.scope, 'main'),
  );

// As ChatScope.actsAsMain.
const actsAsMain = or(eq(chat.scope, 'main'), isNotNull(chat.question));

@Injectable()
export class DrizzleMainChats implements MainChatsPort {
  constructor(private readonly context: DrizzleContext) {}

  async mainOf(teamId: TeamId, agentId: AgentId): Promise<ChatId | null> {
    const row = firstOf(
      await this.context.db
        .select({ id: chat.id })
        .from(chat)
        .where(isMainOf(teamId, agentId)),
    );

    return row ? ChatId.of(row.id) : null;
  }

  async heldMainOf(teamId: TeamId, agentId: AgentId): Promise<ChatId | null> {
    const row = firstOf(
      await this.context.db
        .select({ id: chat.id })
        .from(chat)
        .where(isMainOf(teamId, agentId))
        .for('update'),
    );

    return row ? ChatId.of(row.id) : null;
  }

  async runsFor(teamId: TeamId, agentId: AgentId): Promise<readonly RunId[]> {
    const rows = await this.context.db
      .select({ runId: chat.currentRunId })
      .from(chat)
      .where(
        and(
          eq(chat.teamId, teamId.value),
          eq(chat.agentId, agentId.value),
          actsAsMain,
          isNotNull(chat.currentRunId),
        ),
      );

    return rows.flatMap(({ runId }) =>
      nonEmpty(runId) ? [RunId.of(runId)] : [],
    );
  }

  async pushedBy(
    runs: readonly RunId[],
    to: readonly BranchOfMain[],
  ): Promise<readonly Branch[]> {
    const pushed = await this.effects.known(
      to.map(pushesTo),
      runs.map((each) => each.value),
    );

    return to.flatMap((each) =>
      pushed.some(({ scope }) => scope === pushesTo(each)) ? [each.branch] : [],
    );
  }

  async recordPush(runId: RunId, to: BranchOfMain): Promise<void> {
    await this.effects.claim(pushOf(runId, to));
  }

  async pushedFrom(
    from: ChatId,
    to: BranchOfMain,
    commit: CommitSha,
  ): Promise<PushedFrom | null> {
    if (await this.has(commitFrom(from, to, commit))) {
      return 'this-chat';
    }

    return (await this.has(commitOn(to, commit))) ? 'another-chat' : null;
  }

  async recordCommit(
    from: ChatId,
    to: BranchOfMain,
    commit: CommitSha,
  ): Promise<void> {
    await this.effects.claim(commitOn(to, commit));
    await this.effects.claim(commitFrom(from, to, commit));
  }

  private async has(effect: Effect): Promise<boolean> {
    return (await this.effects.find(effect)).state !== 'none';
  }

  // On the connection of the transaction, unlike the effects that others claim.
  private get effects(): DrizzleEffects {
    return new DrizzleEffects(this.context.db);
  }
}
