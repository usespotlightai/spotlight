import type { RunGrantsStage } from '@secrets/domain/aggregates/run-grants.aggregate';
import type { SecretFetcher } from '@secrets/domain/value-objects/secret-fetcher.vo';
import type { SecretGrant } from '@secrets/domain/value-objects/secret-grant.vo';
import type { runGrants } from '@secrets/infrastructure/persistence/drizzle/schemas/secret.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

type StagedRow = Pick<typeof runGrants.$inferSelect, 'leaseLost' | 'endedAt'>;

export const runGrantsStageOf = (
  row: StagedRow,
  grants: readonly SecretGrant[],
  fetcher: SecretFetcher | null,
): RunGrantsStage => {
  if (row.endedAt === null && !row.leaseLost) {
    return { kind: 'active', grants, fetcher };
  }

  if (grants.length > 0) {
    throw new InconsistentStateError(
      'run grants',
      'holds secrets granted to a lease that is over',
    );
  }

  if (row.endedAt !== null) {
    return {
      kind: 'ended',
      at: row.endedAt,
      leaseLost: row.leaseLost,
      fetcher,
    };
  }

  if (fetcher) {
    throw new InconsistentStateError(
      'run grants',
      'lost its lease but keeps who fetched under it',
    );
  }

  return { kind: 'lease-lost' };
};
