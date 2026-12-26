import { aCheck } from '@replays/domain/replays.fake-spec';
import {
  AskedPush,
  type PushStanding,
} from '@replays/domain/value-objects/asked-push.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { describe, expect, it } from 'vitest';

const HEAD = { commit: 'a'.repeat(40), merged: 'c'.repeat(40) };
const REF = PlannedRef.of({ commit: 'b'.repeat(40), pullRequest: 42 });

const checkedAs = (
  standing: PushStanding,
  again: boolean,
  stopsOthers: boolean,
) => AskedPush.of(REF, standing, []).checkedAs({ again, stopsOthers });

describe('AskedPush', () => {
  it('takes the head, by its full or short name, and the commit that merges it for a try as the newest push', () => {
    expect(AskedPush.isAtHead(HEAD.commit, HEAD)).toBe(true);
    expect(AskedPush.isAtHead('aaaaaaa', HEAD)).toBe(true);
    expect(AskedPush.isAtHead(HEAD.merged, HEAD)).toBe(true);
    expect(AskedPush.isAtHead('b'.repeat(40), HEAD)).toBe(false);
    expect(AskedPush.isAtHead('c'.repeat(40), { ...HEAD, merged: null })).toBe(
      false,
    );
  });

  it('takes a commit that does not hold the head as an older push, and cannot tell one that does', () => {
    expect(AskedPush.besideHead(HEAD, 'b'.repeat(40))).toBe('older');
    expect(AskedPush.besideHead(HEAD, HEAD.commit)).toBe('unknown');
    expect(AskedPush.besideHead(HEAD, null)).toBe('unknown');
  });

  it('is checked as its pull request, but for an older push, or an unknown one asked for again while others run', () => {
    const alone = PlannedRef.of({ commit: REF.commit });

    expect(checkedAs('newest', true, true)).toEqual(REF);
    expect(checkedAs('older', false, false)).toEqual(alone);
    expect(checkedAs('unknown', true, true)).toEqual(alone);
    expect(checkedAs('unknown', false, true)).toEqual(REF);
    expect(checkedAs('unknown', true, false)).toEqual(REF);
  });

  it('may be the newest no more once a check started that it did not know', () => {
    const check = aCheck();

    expect(AskedPush.of(REF, 'newest', [check]).isOutdatedBy([check])).toBe(
      false,
    );
    expect(AskedPush.first(REF).isFollowedBy([check])).toBe(true);
    expect(AskedPush.first(REF).isOutdatedBy([check])).toBe(true);
    expect(AskedPush.of(REF, 'older', []).isOutdatedBy([check])).toBe(false);
  });
});
