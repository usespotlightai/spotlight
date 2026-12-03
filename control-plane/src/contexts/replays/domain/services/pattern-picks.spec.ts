import { patternPickOf } from '@replays/domain/services/pattern-picks';
import type { PatternDrop } from '@replays/domain/services/pattern-recurrence';
import { NO_CONSTRAINTS } from '@replays/domain/services/search-picks';
import { regressionsOf } from '@replays/domain/services/search-regressions';
import type { SearchScores } from '@replays/domain/services/search-scores';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { describe, expect, it } from 'vitest';

type Scored = SearchScores['candidates'][number];

const scored = (name: string, over: Partial<Scored> = {}): Scored => ({
  candidateId: CandidateId.of(name),
  searchedGain: null,
  heldOutGain: null,
  searchedPairs: null,
  heldOutPairs: null,
  searchedSignificance: 'within-noise',
  heldOutSignificance: null,
  regressions: regressionsOf(0, 0),
  replayId: ReplayId.of(`replay_${name}`),
  heldOutReplayId: null,
  seed: false,
  finished: true,
  searchScore: 0.5,
  searchInterval: null,
  searchScored: 7,
  searchedTasks: 7,
  heldOutTasks: 0,
  observability: null,
  heldOutScore: null,
  heldOutInterval: null,
  costPerRun: 1,
  spent: Money.none('USD'),
  ...over,
});

const scoresOf = (...candidates: Scored[]): SearchScores => ({
  seed: scored('seed', { seed: true, searchedSignificance: null }),
  candidates,
});

const drop = (seedRecurs: number, candidateRecurs: number): PatternDrop => ({
  tasks: 4,
  seedRecurs,
  candidateRecurs,
});

describe('picking a candidate for a pattern', () => {
  it('picks the candidate that cuts the pattern most, even when it succeeds no more often', () => {
    expect(
      patternPickOf(
        scoresOf(scored('some'), scored('most'), scored('none')),
        new Map([
          ['some', drop(4, 2)],
          ['most', drop(4, 0)],
          ['none', drop(4, 4)],
        ]),
        null,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of('most') });
  });

  it('ranks by the share of the seed’s recurring tasks a candidate cut, not by how many tasks it was compared on', () => {
    expect(
      patternPickOf(
        scoresOf(scored('wide'), scored('narrow')),
        new Map([
          ['wide', { tasks: 8, seedRecurs: 8, candidateRecurs: 4 }],
          ['narrow', { tasks: 3, seedRecurs: 3, candidateRecurs: 0 }],
        ]),
        null,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of('narrow') });
  });

  it('declines when no candidate cut the pattern clearly, or the one that did succeeds less often', () => {
    expect(
      patternPickOf(
        scoresOf(scored('barely')),
        new Map([['barely', drop(4, 3)]]),
        null,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'pattern-not-dropped' });
    expect(
      patternPickOf(
        scoresOf(scored('worse', { heldOutSignificance: 'worse' })),
        new Map([['worse', drop(4, 0)]]),
        null,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'success-regressed' });
  });

  it('keeps to the same constraints as any pick', () => {
    const scores = scoresOf(scored('fix'));
    const drops = new Map([['fix', drop(3, 0)]]);

    expect(
      patternPickOf(scores, drops, null, {
        ...NO_CONSTRAINTS,
        rejected: [CandidateId.of('fix')],
      }),
    ).toEqual({ outcome: 'declined', reason: 'rejected-before' });
    expect(
      patternPickOf(scores, drops, null, {
        ...NO_CONSTRAINTS,
        pullRequestOpen: true,
      }),
    ).toEqual({ outcome: 'declined', reason: 'pull-request-open' });
    expect(patternPickOf(scoresOf(), new Map(), null, NO_CONSTRAINTS)).toEqual({
      outcome: 'declined',
      reason: 'no-candidate',
    });
    expect(
      patternPickOf(
        scores,
        new Map([['fix', { tasks: 0, seedRecurs: 0, candidateRecurs: 0 }]]),
        null,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'inconclusive', compared: 0 });
  });
});
