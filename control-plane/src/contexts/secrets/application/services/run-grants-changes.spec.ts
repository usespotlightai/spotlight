import { RunGrantsChanges } from '@secrets/application/services/run-grants-changes';
import type { RunGrants } from '@secrets/domain/aggregates/run-grants.aggregate';
import { RunGrantsVersionConflictError } from '@secrets/domain/exceptions/run-grants-version-conflict.error';
import { BoundHost } from '@secrets/domain/value-objects/bound-host.vo';
import { Recipient } from '@secrets/domain/value-objects/recipient.vo';
import { RunLease } from '@secrets/domain/value-objects/run-lease.vo';
import { SecretFetcher } from '@secrets/domain/value-objects/secret-fetcher.vo';
import { SecretGrant } from '@secrets/domain/value-objects/secret-grant.vo';
import { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import {
  InMemoryGrants,
  NOW,
  WORKSPACE,
} from '@secrets/testing/secrets.fakes.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const LEASE = RunLease.of(RunId.of('run_1'), 1);
const RUN = { lease: LEASE, workspaceId: WORKSPACE };

class Contended extends InMemoryGrants {
  constructor(private conflicts: number) {
    super();
  }

  override async save(grants: RunGrants): Promise<void> {
    if (this.conflicts > 0) {
      this.conflicts -= 1;
      throw new RunGrantsVersionConflictError(grants.runId.value);
    }

    await super.save(grants);
  }
}

const pinning = (current: RunGrants) =>
  current.recordFetch(
    LEASE,
    SecretFetcher.sidecar(Recipient.of('recipient-key')),
  );

describe('RunGrantsChanges', () => {
  it('reads the grants again and retries when another change landed first', async () => {
    const grants = new Contended(2);

    await new RunGrantsChanges(grants).changed(RUN, pinning);

    expect(grants.of('run_1')?.recipient?.key).toBe('recipient-key');
  });

  it('lands each of twenty changes that load the same grants at once', async () => {
    const grants = new InMemoryGrants();
    const changes = new RunGrantsChanges(grants);
    const hosts = Array.from({ length: 20 }, (_, at) => `api${at}.example.com`);

    await Promise.all(
      hosts.map((host) =>
        changes.changed(RUN, (current) =>
          current.grant(LEASE, [
            SecretGrant.of({
              runId: LEASE.runId,
              workspaceId: WORKSPACE,
              secretId: SecretId.of('secret_linear'),
              host: BoundHost.of(host),
            }),
          ]),
        ),
      ),
    );

    expect(grants.all.map((each) => each.host.value).sort()).toEqual(
      [...hosts].sort(),
    );
  });

  it('gives up once the grants keep moving on', async () => {
    await expect(
      new RunGrantsChanges(new Contended(20)).changed(RUN, pinning),
    ).rejects.toThrow(RunGrantsVersionConflictError);
  });

  it('writes nothing when the change leaves the grants as they were', async () => {
    const grants = new InMemoryGrants();

    await new RunGrantsChanges(grants).changed(RUN, (current) =>
      current.grant(LEASE, []),
    );

    expect(grants.of('run_1')).toBeNull();
  });

  it('ends nothing for a run that was never granted anything', async () => {
    const grants = new InMemoryGrants();

    await new RunGrantsChanges(grants).changedIfExists(LEASE.runId, (current) =>
      current.end(NOW),
    );

    expect(grants.of('run_1')).toBeNull();
  });

  it('saves a change once, saying whether it landed', async () => {
    const grants = new Contended(1);
    const changes = new RunGrantsChanges(grants);

    await changes.changed(RUN, pinning);

    const current = await grants.find(LEASE.runId);

    if (current === null) {
      throw new Error('expected grants for the run');
    }

    expect(await changes.saveIgnoringConflict(current, current.end(NOW))).toBe(
      true,
    );
    expect(
      await changes.saveIgnoringConflict(current, current.loseLease(LEASE)),
    ).toBe(false);
    expect(await changes.saveIgnoringConflict(current, current)).toBe(false);
  });
});
