import type { InviteStage } from '@identity/domain/aggregates/workspace-invite.aggregate';
import type { workspaceInvite } from '@identity/infrastructure/persistence/drizzle/schemas/workspace.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

type StagedRow = Pick<
  typeof workspaceInvite.$inferSelect,
  'acceptedAt' | 'acceptedById' | 'revokedAt'
>;

export const inviteStageOf = (row: StagedRow): InviteStage => {
  const by = nonEmpty(row.acceptedById) ? UserId.of(row.acceptedById) : null;

  if (row.acceptedAt === null) {
    if (by) {
      throw new InconsistentStateError(
        'invite',
        'was accepted by somebody at no time',
      );
    }

    return row.revokedAt === null
      ? { kind: 'pending' }
      : { kind: 'revoked', at: row.revokedAt };
  }

  if (row.revokedAt !== null) {
    throw new InconsistentStateError('invite', 'was both accepted and revoked');
  }

  return { kind: 'accepted', at: row.acceptedAt, by };
};
