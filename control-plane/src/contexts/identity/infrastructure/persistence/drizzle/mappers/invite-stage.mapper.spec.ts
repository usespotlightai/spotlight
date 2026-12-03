import { inviteStageOf } from '@identity/infrastructure/persistence/drizzle/mappers/invite-stage.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-11-01T09:00:00.000Z');

describe('inviteStageOf', () => {
  it('reads a pending, an accepted and a revoked invite', () => {
    expect(
      inviteStageOf({ acceptedAt: null, acceptedById: null, revokedAt: null }),
    ).toEqual({ kind: 'pending' });
    expect(
      inviteStageOf({
        acceptedAt: AT,
        acceptedById: 'user_ada',
        revokedAt: null,
      }),
    ).toEqual({ kind: 'accepted', at: AT, by: UserId.of('user_ada') });
    expect(
      inviteStageOf({ acceptedAt: null, acceptedById: null, revokedAt: AT }),
    ).toEqual({ kind: 'revoked', at: AT });
  });

  it('reads an invite accepted by an account since deleted', () => {
    expect(
      inviteStageOf({ acceptedAt: AT, acceptedById: null, revokedAt: null }),
    ).toEqual({ kind: 'accepted', at: AT, by: null });
  });

  it('rejects an invite both accepted and revoked', () => {
    expect(() =>
      inviteStageOf({
        acceptedAt: AT,
        acceptedById: 'user_ada',
        revokedAt: AT,
      }),
    ).toThrow(
      new InconsistentStateError('invite', 'was both accepted and revoked'),
    );
  });

  it('rejects an invite accepted by somebody at no time', () => {
    expect(() =>
      inviteStageOf({
        acceptedAt: null,
        acceptedById: 'user_ada',
        revokedAt: null,
      }),
    ).toThrow(
      new InconsistentStateError(
        'invite',
        'was accepted by somebody at no time',
      ),
    );
  });
});
