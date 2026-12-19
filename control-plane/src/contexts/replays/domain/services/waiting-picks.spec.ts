import { changeStatusOf } from '@replays/domain/services/change-status';
import { waitedPickOf } from '@replays/domain/services/waiting-picks';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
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
