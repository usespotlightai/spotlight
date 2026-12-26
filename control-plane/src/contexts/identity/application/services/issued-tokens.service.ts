import type { OidcTrustDeleted } from '@identity/domain/events/oidc-trust-deleted.event';
import { WorkspaceTokenVersionConflictError } from '@identity/domain/exceptions/workspace-token-version-conflict.error';
import type { WorkspaceTokenRepository } from '@identity/domain/repositories/workspace-token.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

const EXPIRE_BATCH = 100;

export class IssuedTokens {
  readonly #entries: EntriesApart;

  constructor(
    private readonly tokens: WorkspaceTokenRepository,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    apart: EntriesApartOf,
  ) {
    this.#entries = apart.job('Expiring issued tokens');
  }

  async revokeIssuedBy(deleted: OidcTrustDeleted): Promise<void> {
    const by = ChangeActor.spotlight(deleted.workspaceId);

    for (const token of await this.tokens.issuedByTrust(deleted.trustId)) {
      await this.ignoringVersionConflict(() =>
        this.transaction.inTransaction(() =>
          this.tokens.save(token.revoke(by)),
        ),
      );
    }
  }

  async expireDue(): Promise<number> {
    const now = this.clock.now();
    const expired = await this.tokens.dueToExpireBy(
      now,
      EXPIRE_BATCH,
      this.#entries.resting(),
    );

    for (const { id, workspaceId } of expired) {
      await this.#entries.work(
        { key: id.value, about: { workspaceId: workspaceId.value } },
        async () => {
          const token = await this.tokens.find(id);

          if (token?.isDueToExpireAt(now)) {
            await this.ignoringVersionConflict(() =>
              this.transaction.inTransaction(() =>
                this.tokens.save(token.expire(now)),
              ),
            );
          }
        },
      );
    }

    return expired.length;
  }

  private async ignoringVersionConflict(
    write: () => Promise<void>,
  ): Promise<void> {
    try {
      await write();
    } catch (error) {
      if (!(error instanceof WorkspaceTokenVersionConflictError)) {
        throw error;
      }
    }
  }
}
