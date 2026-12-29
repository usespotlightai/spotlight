import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ChatOwnership } from '@work/domain/services/chat-access';
import {
  ChatScope,
  type ChatScopeKind,
} from '@work/domain/value-objects/chat-scope.vo';
import { chat } from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';

export const chatOwnershipColumns = {
  startedById: chat.startedById,
  scope: chat.scope,
  agentId: chat.agentId,
  teamId: chat.teamId,
};

export const chatOwnershipOf = (row: {
  readonly startedById: string | null;
  readonly scope: ChatScopeKind;
  readonly agentId: string | null;
}): ChatOwnership => ({
  startedBy: nonEmpty(row.startedById) ? UserId.of(row.startedById) : null,
  scope: ChatScope.rehydrate(
    row.scope,
    nonEmpty(row.agentId) ? AgentId.of(row.agentId) : null,
  ),
});
