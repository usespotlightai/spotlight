import { aCheck, LIVE_HASHES } from '@replays/domain/replays.fake-spec';
import { AskedPush } from '@replays/domain/value-objects/asked-push.vo';
import { CheckedChange } from '@replays/domain/value-objects/checked-change.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { describe, expect, it } from 'vitest';

const HEAD = { commit: 'a'.repeat(40), merged: 'c'.repeat(40) };
const REF = PlannedRef.of({ commit: 'b'.repeat(40), pullRequest: 42 });
const OTHER = 'b'.repeat(40);

describe('AskedPush', () => {
  it('takes the head, by its full or short name, as the newest push', () => {
    expect(AskedPush.isHead(HEAD.commit, HEAD)).toBe(true);
    expect(AskedPush.isHead('aaaaaaa', HEAD)).toBe(true);
    expect(AskedPush.isHead(HEAD.merged, HEAD)).toBe(false);
  });

  it('takes a commit that does not hold the head as an older push, and cannot tell one that does', () => {
    expect(AskedPush.besideHead(OTHER, HEAD, OTHER)).toBe('older');
    expect(AskedPush.besideHead(OTHER, HEAD, HEAD.commit)).toBe('unknown');
    expect(AskedPush.besideHead(OTHER, HEAD, null)).toBe('unknown');
  });

  it('takes the try merge as the newest push only if it merges the head, not one from before it', () => {
    expect(AskedPush.besideHead(HEAD.merged, HEAD, HEAD.commit)).toBe('newest');
    expect(AskedPush.besideHead(HEAD.merged, HEAD, OTHER)).toBe('unknown');
    expect(AskedPush.besideHead(HEAD.merged, HEAD, null)).toBe('unknown');
  });

  it('takes no commit of the base branch as an older push', () => {
    expect(AskedPush.besideBase(true)).toBe('unknown');
    expect(AskedPush.besideBase(false)).toBe('older');
  });

  it('may be the newest no more once a check of another change started that it did not know', () => {
    const check = aCheck();
    const other = CheckedChange.of(LIVE_HASHES, LIVE_HASHES);
    const newest = AskedPush.of(REF, 'newest', []);

    expect(newest.isFollowedBy([check], other)).toBe(true);
    expect(newest.isOutdatedBy([check], other)).toBe(true);
    expect(newest.isFollowedBy([check], check.change)).toBe(false);
    expect(newest.isOutdatedBy([check], check.change)).toBe(false);
    expect(
      AskedPush.of(REF, 'newest', [check]).isOutdatedBy([check], other),
    ).toBe(false);
    expect(AskedPush.of(REF, 'older', []).isOutdatedBy([check], other)).toBe(
      false,
    );
    expect(AskedPush.of(REF, 'unknown', []).isOutdatedBy([check], other)).toBe(
      false,
    );
  });
});
