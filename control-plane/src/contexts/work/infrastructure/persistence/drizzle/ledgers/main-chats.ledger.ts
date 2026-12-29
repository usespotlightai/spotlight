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
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { chat } from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { and, eq, isNotNull, or } from 'drizzle-orm';

const pushOf = (
  runId: RunId,
  { main, repository, branch }: BranchOfMain,
): Effect => ({
  scope: `chat-push:${main.value}:${repository.value.toLowerCase()}:${branch.value}`,
  key: runId.value,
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

  async hasPushed(runId: RunId, to: BranchOfMain): Promise<boolean> {
    return (await this.effects.find(pushOf(runId, to))).state !== 'none';
  }

  async recordPush(runId: RunId, to: BranchOfMain): Promise<void> {
    await this.effects.claim(pushOf(runId, to));
  }

  // On the connection of the transaction, unlike the effects that others claim.
  private get effects(): DrizzleEffects {
    return new DrizzleEffects(this.context.db);
  }
}
