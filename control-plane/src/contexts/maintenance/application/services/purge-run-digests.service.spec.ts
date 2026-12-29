import { PurgeRunDigests } from '@maintenance/application/services/purge-run-digests.service';
import type { StoredRunDigest } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { RunDigestVersionConflictError } from '@maintenance/domain/exceptions/run-digest-version-conflict.error';
import type { RunDigestRepository } from '@maintenance/domain/repositories/run-digest.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const DAY_MS = 24 * 60 * 60 * 1000;

const digestsAt = (count: number): (StoredRunDigest & { at: Date })[] =>
  Array.from({ length: count }, (_, index) => ({
    runId: RunId.of(`run_${index}`),
    attempt: 1,
    state: 'digested',
    shape: 1,
    version: 0,
    at: new Date(NOW.getTime() - (index % 2 === 0 ? 31 : 29) * DAY_MS),
  }));

const world = (count: number, conflicts: readonly string[] = []) => {
  const kept = digestsAt(count);
  let conflicting = [...conflicts];
  const cutoffs: Date[] = [];
  const digests = partial<RunDigestRepository>({
    recordedBefore: async (cutoff, max) => {
      cutoffs.push(cutoff);
      return kept
        .filter((each) => each.at.getTime() < cutoff.getTime())
        .slice(0, max);
    },
    remove: async (digest) => {
      if (conflicting.includes(digest.runId.value)) {
        conflicting = conflicting.filter((each) => each !== digest.runId.value);
        throw new RunDigestVersionConflictError();
      }

      kept.splice(
        kept.findIndex((each) => each.runId.equals(digest.runId)),
        1,
      );
    },
  });

  return {
    kept,
    cutoffs,
    purging: new PurgeRunDigests(digests, {
      now: () => NOW,
      sleep: async () => {},
    }),
  };
};

describe('purging run digests', () => {
  it('removes the digests recorded more than 30 days ago in batches, and keeps the rest', async () => {
    const { kept, cutoffs, purging } = world(1_000);

    expect(await purging.purge()).toBe(500);
    expect(kept).toHaveLength(500);
    expect(cutoffs[0]).toEqual(new Date(NOW.getTime() - 30 * DAY_MS));
    expect(cutoffs).toHaveLength(3);
  });

  it('leaves a digest that changed since it was read for the next purge', async () => {
    const { kept, purging } = world(4, ['run_0']);

    expect(await purging.purge()).toBe(1);
    expect(kept.map((each) => each.runId.value)).toEqual([
      'run_0',
      'run_1',
      'run_3',
    ]);
    expect(await purging.purge()).toBe(1);
  });

  it('purges at most once in 6 hours when it runs as a timed job', async () => {
    const { cutoffs, purging } = world(2);

    await purging.processDue();
    await purging.processDue();

    expect(cutoffs).toHaveLength(1);
  });

  it('removes no more digests once the process stops', async () => {
    const { kept, purging } = world(1_000);

    expect(await purging.purge(AbortSignal.abort())).toBe(0);
    expect(kept).toHaveLength(1_000);
  });
});
