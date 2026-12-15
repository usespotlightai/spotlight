import { CommitSha } from '@work/domain/value-objects/commit-sha.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { describe, expect, it } from 'vitest';

const NONE = '0'.repeat(40);
const OURS = 'a'.repeat(40);
const PUSHED = 'b'.repeat(40);
const THEIRS = 'c'.repeat(40);

const sha = (value: string) => CommitSha.of(value);

describe('RefUpdate, proven to have landed with no report', () => {
  const update = RefUpdate.of({
    ref: 'refs/heads/fix',
    from: OURS,
    to: PUSHED,
  });

  it('landed when its ref moved from `from` to `to`', () => {
    expect(update.landedBetween(sha(OURS), sha(PUSHED))).toBe(true);
  });

  it('did not land when its ref stood elsewhere before, though it now stands at `to`', () => {
    expect(update.landedBetween(sha(THEIRS), sha(PUSHED))).toBe(false);
  });

  it('did not land when its ref has not moved', () => {
    expect(update.landedBetween(sha(OURS), sha(OURS))).toBe(false);
  });

  it('did not land when its ref was not read before', () => {
    expect(update.landedBetween(null, sha(PUSHED))).toBe(false);
  });

  it('landed a new branch that did not exist before', () => {
    expect(
      RefUpdate.of({
        ref: 'refs/heads/fix',
        from: NONE,
        to: PUSHED,
      }).landedBetween(null, sha(PUSHED)),
    ).toBe(true);
  });

  it('never proves a delete', () => {
    expect(
      RefUpdate.of({
        ref: 'refs/heads/fix',
        from: OURS,
        to: NONE,
      }).landedBetween(sha(OURS), null),
    ).toBe(false);
  });
});
