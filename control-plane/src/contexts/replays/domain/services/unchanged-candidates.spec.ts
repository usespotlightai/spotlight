import { HASHES, LIVE_HASHES } from '@replays/domain/replays.fake-spec';
import type { SearchScores } from '@replays/domain/services/search-scores';
import { changedScoresOf } from '@replays/domain/services/unchanged-candidates';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

type CandidateScores = SearchScores['seed'];

const scoresFor = (id: string): CandidateScores =>
  partial<CandidateScores>({ candidateId: CandidateId.of(id), seed: false });

const SCORES: SearchScores = {
  seed: partial<CandidateScores>({
    candidateId: CandidateId.of('live'),
    seed: true,
  }),
  candidates: [scoresFor('as-live'), scoresFor('changed')],
};

describe('the scores of the candidates that change something', () => {
  it('leaves out a candidate that runs as the seed, and keeps the seed and the others', () => {
    const changed = changedScoresOf(
      SCORES,
      { id: CandidateId.of('live'), hashes: LIVE_HASHES },
      [
        { id: CandidateId.of('live'), hashes: LIVE_HASHES },
        { id: CandidateId.of('as-live'), hashes: LIVE_HASHES },
        { id: CandidateId.of('changed'), hashes: HASHES },
      ],
    );

    expect(changed.seed).toBe(SCORES.seed);
    expect(changed.candidates.map((each) => each.candidateId.value)).toEqual([
      'changed',
    ]);
  });

  it('keeps the scores as they are when every candidate changes something', () => {
    expect(
      changedScoresOf(
        SCORES,
        { id: CandidateId.of('live'), hashes: LIVE_HASHES },
        [{ id: CandidateId.of('changed'), hashes: HASHES }],
      ),
    ).toBe(SCORES);
  });
});
