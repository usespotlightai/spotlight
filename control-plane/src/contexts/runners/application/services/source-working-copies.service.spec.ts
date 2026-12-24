import { SourceWorkingCopies } from '@runners/application/services/source-working-copies.service';
import {
  aPullPool,
  aTrust,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { describe, expect, it } from 'vitest';

describe('SourceWorkingCopies', () => {
  it('tells whether the pool or the trust that a host came in through still exists', async () => {
    const pool = aPullPool();
    const trust = aTrust();
    const kept = new SourceWorkingCopies(
      { find: async (id) => (id.equals(pool.id) ? pool : null) },
      { find: async (id) => (id.equals(trust.id) ? trust : null) },
    );
    const deleted = new SourceWorkingCopies(
      { find: async () => null },
      { find: async () => null },
    );

    for (const through of [pool, trust]) {
      const source = CredentialSource.ofId(through.id);
      await expect(kept.exists(source)).resolves.toBe(true);
      await expect(deleted.exists(source)).resolves.toBe(false);
    }
    await expect(kept.exists(null)).resolves.toBe(false);
  });
});
