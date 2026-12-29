import type {
  HeldOutReplay,
  Search,
} from '@replays/domain/aggregates/search.aggregate';
import { candidateStagesOf } from '@replays/domain/services/candidate-stages';
import {
  catastropheBoundOf,
  controlSizingOf,
} from '@replays/domain/services/catastrophe-bound';
import { signTestOf } from '@replays/domain/services/sign-test';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type {
  SearchPick,
  SearchPickDecline,
} from '@replays/domain/value-objects/search-pick';
import type { SearchProposal } from '@replays/domain/value-objects/search-proposal.vo';
import type { SearchReplay } from '@replays/domain/value-objects/search-replay.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const SEED = CandidateId.of('cand_seed');

const proposed = (id: string, finished = true): SearchProposal =>
  partial<SearchProposal>({
    candidateId: CandidateId.of(id),
    replay: partial<SearchReplay>({ hasFinished: finished }),
  });

const heldOut = (id: string): HeldOutReplay =>
  partial<HeldOutReplay>({ candidateId: CandidateId.of(id) });

const aSearch = (shape: {
  proposals: readonly string[];
  heldOut: readonly string[];
  pick: SearchPick | null;
  ended?: boolean;
  gateStoppedFor?: Search['gateStoppedFor'];
}): Search =>
  partial<Search>({
    endedAt: shape.ended === false ? null : new Date('2026-12-01'),
    seed: partial<Search['seed']>({ candidateId: SEED }),
    proposals: [
      proposed(SEED.value),
      ...shape.proposals.map((each) => proposed(each)),
      proposed('cand_unfinished', false),
    ],
    heldOut: shape.heldOut.map(heldOut),
    pick: shape.pick,
    gateStoppedFor: shape.gateStoppedFor ?? null,
  });

const stagesOf = (search: Search) =>
  Object.fromEntries(
    candidateStagesOf(search).map((each) => [
      each.candidateId.value,
      each.stage,
    ]),
  );

describe('how far each candidate of an ended search got', () => {
  it('says nothing of them when its gate was stopped before it could decide', () => {
    expect(
      stagesOf(
        aSearch({
          proposals: ['cand_a'],
          heldOut: ['cand_a'],
          pick: { outcome: 'declined', reason: 'inconclusive' },
          gateStoppedFor: 'requested',
        }),
      ),
    ).toEqual({});
  });

  it('drops those not held out at the screen, and names the pick among those held out', () => {
    expect(
      stagesOf(
        aSearch({
          proposals: ['cand_a', 'cand_b', 'cand_c'],
          heldOut: ['cand_b', 'cand_c'],
          pick: { outcome: 'picked', candidateId: CandidateId.of('cand_c') },
        }),
      ),
    ).toEqual({
      cand_a: 'screened-out',
      cand_b: 'not-picked',
      cand_c: 'picked',
    });
  });

  it('names a pick a pattern search made on searched replays alone', () => {
    expect(
      stagesOf(
        aSearch({
          proposals: ['cand_a', 'cand_b'],
          heldOut: ['cand_b'],
          pick: { outcome: 'picked', candidateId: CandidateId.of('cand_a') },
        }),
      ),
    ).toEqual({ cand_a: 'picked', cand_b: 'not-picked' });
  });

  it('reads a decline as the held-out candidate’s own only when it was the one candidate replayed', () => {
    const declined =
      (reason: SearchPickDecline) => (proposals: readonly string[]) =>
        stagesOf(
          aSearch({
            proposals,
            heldOut: ['cand_a'],
            pick: { outcome: 'declined', reason },
          }),
        );

    expect(declined('success-regressed')(['cand_a'])).toEqual({
      cand_a: 'gate-regressed',
    });
    expect(declined('success-regressed')(['cand_a', 'cand_b'])).toEqual({
      cand_a: 'not-picked',
      cand_b: 'screened-out',
    });
    expect(declined('pattern-not-dropped')(['cand_a']).cand_a).toBe(
      'gate-failed',
    );
    expect(declined('catastrophic-loss')(['cand_a']).cand_a).toBe(
      'gate-regressed',
    );
    expect(declined('pattern-not-proven')(['cand_a']).cand_a).toBe(
      'gate-failed',
    );
    expect(declined('control-underpowered')(['cand_a']).cand_a).toBe(
      'not-picked',
    );
    expect(declined('likely-overfit')(['cand_a']).cand_a).toBe('not-picked');
    expect(declined('needs-a-person')(['cand_a']).cand_a).toBe('not-picked');
  });

  it('reads each held-out candidate’s own gate statistics, beside another one picked', () => {
    const sizing = controlSizingOf(0.1, 0.25, { candidate: 2, seed: 2 });
    const proofOf = (
      id: string,
      losses: readonly number[],
      passes: boolean,
    ) => ({
      candidateId: CandidateId.of(id),
      pattern: {
        ...signTestOf({ wins: passes ? 6 : 1, losses: 0, ties: 0 }, 2),
        searchedDrop: null,
        heldOutDrop: null,
        fitted: false,
      },
      control: catastropheBoundOf(
        losses.map((loss) => ({ candidate: 1 - loss, baseline: 1 })),
        sizing,
      ),
    });

    expect(
      stagesOf(
        aSearch({
          proposals: ['cand_a', 'cand_b', 'cand_c'],
          heldOut: ['cand_a', 'cand_b', 'cand_c'],
          pick: {
            outcome: 'picked',
            candidateId: CandidateId.of('cand_c'),
            proofs: [
              proofOf('cand_a', Array(10).fill(1), true),
              proofOf('cand_b', Array(10).fill(0), false),
              proofOf('cand_c', Array(10).fill(0), true),
            ],
          },
        }),
      ),
    ).toEqual({
      cand_a: 'gate-regressed',
      cand_b: 'gate-failed',
      cand_c: 'picked',
    });
  });

  it('has nothing to say while the search runs, or when it stopped before a pick', () => {
    expect(
      stagesOf(
        aSearch({
          proposals: ['cand_a'],
          heldOut: [],
          pick: null,
          ended: false,
        }),
      ),
    ).toEqual({});
    expect(
      stagesOf(
        aSearch({
          proposals: ['cand_a', 'cand_b'],
          heldOut: ['cand_b'],
          pick: null,
        }),
      ),
    ).toEqual({});
  });
});
