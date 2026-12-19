import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { changeStatusOf } from '@replays/domain/services/change-status';
import {
  outranked,
  waitedPickOf,
  waitTurnOf,
} from '@replays/domain/services/waiting-picks';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const block = (fields: Record<string, unknown> = {}) =>
  StationBlock.of({ key: 'implementation', kind: 'work', ...fields });

const SEED = block({ prompt: 'Build it.', tools: ['checks'] });
// The waiting fix writes the prompt only.
const FIX = {
  from: SEED,
  to: block({ ...SEED.value, prompt: 'Build it. Run bash once.' }),
};

const SEED_FINGERPRINT = StationFingerprint.of('a'.repeat(64));
const MERGED = StationFingerprint.of('b'.repeat(64));

const PROOFS: readonly CandidateProof[] = [];
const PICKED: SearchPick = {
  outcome: 'picked',
  candidateId: CandidateId.of('candidate_fix'),
  proofs: PROOFS,
};

const liveAfter = (fields: Record<string, unknown>) => {
  const live = block({ ...SEED.value, ...fields });

  return { fingerprint: MERGED, status: changeStatusOf(FIX, live) };
};

describe('a pick that waited for another config pull request (R11-P1-104)', () => {
  it('stands while the live config is still the seed it was proved on, as after the other pull request closed', () => {
    expect(
      waitedPickOf(PICKED, SEED_FINGERPRINT, {
        fingerprint: SEED_FINGERPRINT,
        status: { kind: 'pending' },
      }),
    ).toBe(PICKED);
  });

  it('stands when the merged change wrote only fields it leaves alone, as an open config pull request stays open (R11-P2-95)', () => {
    expect(
      waitedPickOf(PICKED, SEED_FINGERPRINT, liveAfter({ tools: [] })),
    ).toBe(PICKED);
  });

  it('declines as live-changed, keeping its proofs, when the merged change wrote a field it writes too', () => {
    expect(
      waitedPickOf(
        PICKED,
        SEED_FINGERPRINT,
        liveAfter({ prompt: 'Build it. Use bash once.' }),
      ),
    ).toEqual({ outcome: 'declined', reason: 'live-changed', proofs: PROOFS });
    expect(
      waitedPickOf(PICKED, SEED_FINGERPRINT, {
        fingerprint: MERGED,
        status: null,
      }),
    ).toMatchObject({ reason: 'live-changed' });
  });

  it('declines as live-changed when the live config already writes what it writes', () => {
    expect(
      waitedPickOf(
        PICKED,
        SEED_FINGERPRINT,
        liveAfter({ prompt: 'Build it. Run bash once.' }),
      ),
    ).toMatchObject({ outcome: 'declined', reason: 'live-changed' });
  });

  it('stands without a live config: the station is gone, which the pick already says', () => {
    expect(waitedPickOf(PICKED, SEED_FINGERPRINT, null)).toBe(PICKED);
  });

  it('leaves a decline as it is', () => {
    const declined: SearchPick = {
      outcome: 'declined',
      reason: 'no-candidate',
    };

    expect(
      waitedPickOf(declined, SEED_FINGERPRINT, liveAfter({ prompt: 'Other.' })),
    ).toBe(declined);
  });
});

const AT = (time: string): Date => new Date(`2026-10-01T${time}:00.000Z`);

const searchOf = (
  id: string,
  started: string,
  ended: string | null,
  pick: 'waits' | 'superseded' | 'other' = 'other',
): Search =>
  partial<Search>({
    id: SearchId.of(id),
    startedAt: AT(started),
    endedAt: ended === null ? null : AT(ended),
    current: ended === null ? 'searching' : 'finished',
    waitsForPullRequest: pick === 'waits',
    pickSuperseded: pick === 'superseded',
  });

describe('which pick that waited for another config pull request is made again (R11-P1-105)', () => {
  // Station 4f8dd738: the openapi search started first and declined last; the bash search started and finished while it ran.
  const openapi = searchOf('openapi', '12:34', '22:44', 'waits');
  const bash = searchOf('bash', '18:08', '21:25');

  it('is one no search that started before it declined, and finished before, outranks', () => {
    expect(outranked(openapi, [openapi, bash])).toBe(false);
    expect(waitTurnOf([openapi], [openapi, bash])).toEqual({
      turn: openapi,
      superseded: [],
    });
    // One still running has no result yet.
    expect(outranked(openapi, [searchOf('running', '20:00', null)])).toBe(
      false,
    );
  });

  it('is outranked by a search that started after it declined, or finished after it, the id breaking a tie', () => {
    expect(outranked(openapi, [searchOf('after', '23:00', null)])).toBe(true);
    expect(outranked(openapi, [searchOf('longer', '20:00', '23:10')])).toBe(
      true,
    );
    expect(outranked(openapi, [searchOf('z_tie', '20:00', '22:44')])).toBe(
      true,
    );
    expect(outranked(openapi, [searchOf('a_tie', '20:00', '22:44')])).toBe(
      false,
    );
  });

  it('of two that waited, is the one that declined last, not the one that started last', () => {
    const earlier = searchOf('bash', '18:08', '21:25', 'waits');

    expect(waitTurnOf([openapi, earlier], [openapi, earlier])).toEqual({
      turn: openapi,
      superseded: [earlier],
    });
  });

  it('takes back a superseded pick no search outranks, and never one that a search outranks, so it does not loop', () => {
    const mistaken = searchOf('openapi', '12:34', '22:44', 'superseded');
    const after = searchOf('after', '23:00', null);

    expect(waitTurnOf([mistaken], [mistaken, bash])).toEqual({
      turn: mistaken,
      superseded: [],
    });
    expect(waitTurnOf([mistaken], [mistaken, bash, after])).toEqual({
      turn: null,
      superseded: [],
    });
  });
});
