import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import { ReplaySideBySideJudgingRequested } from '@replays/domain/events/replay-side-by-side-judging-requested.event';
import { InvalidReplayError } from '@replays/domain/exceptions/invalid-replay.error';
import {
  aReplay,
  BY,
  candidateOf,
  concludedAll,
  CONCLUDING_CHECKS,
  CONCLUDING_VERDICT,
  endOf,
  FINGERPRINT,
  JUDGE,
  later,
  measuresOf,
  NOW,
  pairVerdictOf,
  runOf,
  SEARCH_ID,
  slots,
} from '@replays/domain/replays.fake-spec';
import {
  pairOutcomeOf,
  pairTallyOf,
  taskComparisons,
} from '@replays/domain/services/replay-results';
import type { PairOutcome } from '@replays/domain/value-objects/entry-pairing.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const outsideASearch = (id: string, repeats = 1) =>
  aReplay({
    id,
    count: 2,
    repeats,
    pairwiseReferenceId: 'baseline_1',
    candidate: candidateOf('searched', 'candidate_proposed', JUDGE),
  });

const judging = (id: string, repeats = 1) =>
  aReplay({
    id,
    count: 2,
    repeats,
    pairwiseReferenceId: 'baseline_1',
    searchId: SEARCH_ID,
    candidate: candidateOf('searched', 'candidate_proposed', JUDGE),
  });

const baseline = (repeats = 1) =>
  aReplay({
    id: 'baseline_1',
    count: 2,
    repeats,
    baseline: true,
    candidate: candidateOf('live', 'candidate_live', JUDGE),
  });

const everyOriginal = () => true;

describe('Replay, set side by side with its baseline', () => {
  it('says when one of its entries concludes', () => {
    let replay = judging('replay_1').reserving(
      slots(2),
      (() => {
        let at = 0;
        return () => runOf('replay_1', at++);
      })(),
      new Date(),
    );
    const run = runOf('replay_1', 0);

    replay = replay
      .confirm(run, FINGERPRINT, NOW)
      .recordRunEnd(run, endOf('completed'))
      .measure(run, measuresOf(1), later(61_000))
      .recordReview(run, CONCLUDING_CHECKS, null, later(62_000));
    replay.pullEvents();

    const judged = replay.recordVerdict(run, CONCLUDING_VERDICT, later(63_000));

    expect(judged.pullEvents()).toContainEqual(
      new ReplayEntryConcluded(
        judged.id,
        judged.workspaceId,
        judged.setId,
        run,
      ),
    );
  });

  it('requests a side-by-side judging for every concluded change beside the baseline’s for the same task, once', () => {
    const replay = concludedAll(judging('replay_1'));
    const against = concludedAll(baseline());

    const paired = replay.pairAgainst(
      against.asPairingReference,
      everyOriginal,
    );

    expect(paired.pullEvents()).toEqual(
      [0, 1].map(
        (at) =>
          new ReplaySideBySideJudgingRequested(
            replay.id,
            replay.workspaceId,
            replay.candidateId,
            runOf('replay_1', at),
            runOf('baseline_1', at),
            RunId.of(`original_${at}`),
          ),
      ),
    );
    expect(paired.entries.every((each) => each.pairing?.pending === true)).toBe(
      true,
    );
    expect(replay.awaitedComparisons).toEqual([]);
    expect(paired.awaitedComparisons).toEqual(
      [0, 1].map((at) => ({
        runId: runOf('replay_1', at),
        otherRunId: runOf('baseline_1', at),
      })),
    );
    expect(paired.pairAgainst(against.asPairingReference, everyOriginal)).toBe(
      paired,
    );
  });

  it('requests none outside a search, as for a check, though it keeps the baseline it is measured against', () => {
    const replay = concludedAll(outsideASearch('replay_1'));

    expect(replay.pairs).toBe(false);
    expect(
      replay.pairAgainst(
        concludedAll(baseline()).asPairingReference,
        everyOriginal,
      ),
    ).toBe(replay);
    expect(replay.pairwiseReferenceId?.value).toBe('baseline_1');
  });

  it('sets repeat k beside the baseline’s repeat k, else beside its first repeat', () => {
    const paired = concludedAll(judging('replay_1', 2)).pairAgainst(
      concludedAll(baseline(1)).asPairingReference,
      everyOriginal,
    );

    expect(
      paired.entries.map((each) => [
        each.original.value,
        each.repeat,
        each.pairing?.otherRunId.value,
      ]),
    ).toEqual([
      ['original_0', 1, 'baseline_1_run_0'],
      ['original_1', 1, 'baseline_1_run_1'],
      ['original_0', 2, 'baseline_1_run_0'],
      ['original_1', 2, 'baseline_1_run_1'],
    ]);
  });

  it('requests nothing for a task with no accepted change, no change on either side, or a side not yet concluded', () => {
    const replay = concludedAll(judging('replay_1'));

    expect(
      replay.pairAgainst(
        concludedAll(baseline()).asPairingReference,
        (original) => original.equals(RunId.of('original_0')),
      ).entries[1]?.pairing,
    ).toBeNull();
    expect(
      replay.pairAgainst(
        concludedAll(baseline(), { changedLines: 0 }).asPairingReference,
        everyOriginal,
      ),
    ).toBe(replay);
    expect(
      concludedAll(judging('replay_1'), { changedLines: 0 }).pairAgainst(
        concludedAll(baseline()).asPairingReference,
        everyOriginal,
      ).entries[0]?.pairing,
    ).toBeNull();
    expect(
      replay.pairAgainst(
        concludedAll(baseline(), { judged: false }).asPairingReference,
        everyOriginal,
      ),
    ).toBe(replay);
  });

  it('is never set beside itself, nor is a baseline set beside anything, nor a replay without a judge', () => {
    const replay = concludedAll(judging('replay_1'));
    const against = concludedAll(baseline());

    expect(replay.pairAgainst(replay.asPairingReference, everyOriginal)).toBe(
      replay,
    );
    expect(against.pairAgainst(replay.asPairingReference, everyOriginal)).toBe(
      against,
    );
    expect(
      concludedAll(aReplay({ id: 'unjudged', count: 2 })).pairAgainst(
        against.asPairingReference,
        everyOriginal,
      ).entries[0]?.pairing,
    ).toBeNull();
  });

  it('leaves its entries unpaired, saying so, against a replay judged by another rubric', () => {
    const other = concludedAll(
      aReplay({
        id: 'baseline_1',
        count: 2,
        baseline: true,
        candidate: candidateOf(
          'live',
          'candidate_live',
          JudgeCriteria.of({ claims: ['It does something else.'] }),
        ),
      }),
    );

    expect(
      concludedAll(judging('replay_1'))
        .pairAgainst(other.asPairingReference, everyOriginal)
        .entries.map((each) => each.pairing?.unpaired),
    ).toEqual(['other-rubric', 'other-rubric']);
  });

  it('takes no pairing while it still runs', () => {
    const running = judging('replay_1').reserving(
      slots(2),
      () => RunId.of(`running_${Math.random()}`),
      new Date(),
    );

    expect(running.takesPairings).toBe(false);
    expect(
      running.pairAgainst(
        concludedAll(baseline()).asPairingReference,
        everyOriginal,
      ),
    ).toBe(running);
  });

  it('is set beside only the replay it started paired with', () => {
    const replay = concludedAll(judging('replay_1'));
    const other = concludedAll(
      aReplay({
        id: 'baseline_2',
        count: 2,
        baseline: true,
        candidate: candidateOf('live', 'candidate_live', JUDGE),
      }),
    );

    expect(replay.pairAgainst(other.asPairingReference, everyOriginal)).toBe(
      replay,
    );
    expect(replay.pairwiseReferenceId?.value).toBe('baseline_1');
  });

  it('takes no pairing once stopped or over its budget, but still once finished', () => {
    const finished = concludedAll(judging('replay_1'));
    const stopped = judging('replay_1').stop(NOW, BY, 'search-ended');

    expect(finished.current).toBe('finished');
    expect(finished.takesPairings).toBe(true);
    expect(stopped.takesPairings).toBe(false);
    expect(
      stopped.pairAgainst(
        concludedAll(baseline()).asPairingReference,
        everyOriginal,
      ),
    ).toBe(stopped);
  });

  it('starts paired with the baseline it wants, and never as a baseline or a calibration', () => {
    expect(() =>
      aReplay({
        id: 'baseline_1',
        baseline: true,
        pairwiseReferenceId: 'baseline_0',
        candidate: candidateOf('live', 'candidate_live', JUDGE),
      }),
    ).toThrow(InvalidReplayError);
    expect(() => judging('baseline_1')).toThrow(InvalidReplayError);
  });

  it('records the verdict without changing whether the run succeeded', () => {
    const requested = concludedAll(judging('replay_1')).pairAgainst(
      concludedAll(baseline()).asPairingReference,
      everyOriginal,
    );
    const run = runOf('replay_1', 0);
    const succeeded = requested.entries[0]?.succeeded;
    const chargedBefore = requested.charged.amount;

    const paired = requested.pair(
      run,
      runOf('baseline_1', 0),
      pairVerdictOf('win'),
    );

    expect(paired.entries[0]?.pairing?.verdict?.outcome).toBe('win');
    expect(paired.entries[0]?.succeeded).toBe(succeeded);
    expect(paired.charged.amount).toBeCloseTo(chargedBefore);
    expect(
      paired.pair(run, runOf('baseline_1', 1), pairVerdictOf('loss')),
    ).toBe(paired);
  });

  it('records why a side-by-side judging failed', () => {
    const failed = concludedAll(judging('replay_1'))
      .pairAgainst(concludedAll(baseline()).asPairingReference, everyOriginal)
      .recordPairingFailure(
        runOf('replay_1', 1),
        runOf('baseline_1', 1),
        'no-evidence',
        NOW,
        BY,
      );

    expect(failed.entries[1]?.pairing?.unpaired).toBe('no-evidence');
    expect(failed.entries[1]?.pairing?.pending).toBe(false);
  });

  it('records a pairing that failed on insufficient credits on a finished replay, with nothing left to stop', () => {
    const failed = concludedAll(judging('replay_1'))
      .pairAgainst(concludedAll(baseline()).asPairingReference, everyOriginal)
      .recordPairingFailure(
        runOf('replay_1', 1),
        runOf('baseline_1', 1),
        'insufficient-credits',
        NOW,
        BY,
      );

    expect(failed.entries[1]?.pairing?.unpaired).toBe('insufficient-credits');
    expect(failed.wasStopped).toBe(false);
  });
});

const pairedAs = (
  replay: Replay,
  against: Replay,
  outcomes: readonly PairOutcome[],
): Replay => {
  const requested = replay.pairAgainst(
    against.asPairingReference,
    everyOriginal,
  );

  return requested.entries.reduce(
    (built, entry, at) =>
      built.pair(
        present(entry.run),
        present(entry.pairing?.otherRunId),
        pairVerdictOf(outcomes[at] ?? 'tie'),
      ),
    requested,
  );
};

describe('pairOutcomeOf and pairTallyOf', () => {
  it('reads each task’s side-by-side verdict against the replay it started paired with, and tallies wins, losses and ties', () => {
    const against = concludedAll(baseline());
    const paired = pairedAs(concludedAll(judging('replay_1')), against, [
      'win',
      'loss',
    ]);

    expect(
      taskComparisons(paired.outcome(), against.outcome()).map((each) => [
        each.original,
        each.pair,
      ]),
    ).toEqual([
      ['original_0', 'win'],
      ['original_1', 'loss'],
    ]);
    expect(pairTallyOf(paired.outcome())).toEqual({
      wins: 1,
      losses: 1,
      ties: 0,
    });
    expect(pairTallyOf(paired.outcome(), [RunId.of('original_0')])).toEqual({
      wins: 1,
      losses: 0,
      ties: 0,
    });
  });

  it('keeps its verdicts though a newer baseline is available for comparison', () => {
    const paired = pairedAs(
      concludedAll(judging('replay_1')),
      concludedAll(baseline()),
      ['win', 'win'],
    );
    const newer = concludedAll(
      aReplay({
        id: 'baseline_2',
        count: 2,
        baseline: true,
        candidate: candidateOf('live', 'candidate_live', JUDGE),
      }),
    );

    expect(
      taskComparisons(paired.outcome(), newer.outcome()).map(
        (each) => each.pair,
      ),
    ).toEqual(['win', 'win']);
    expect(pairTallyOf(paired.outcome())).toEqual({
      wins: 2,
      losses: 0,
      ties: 0,
    });
  });

  it('tallies nothing for a replay paired with none', () => {
    expect(pairTallyOf(concludedAll(baseline()).outcome())).toBeNull();
  });

  it('goes by most of a task’s repeats, and calls an even split a tie', () => {
    const against = concludedAll(baseline(2));
    const paired = pairedAs(concludedAll(judging('replay_1', 2)), against, [
      'win',
      'win',
      'win',
      'loss',
    ]);
    const [first, second] = [0, 1].map((original) =>
      paired
        .outcome()
        .entries.filter(
          (each) => each.original.value === `original_${original}`,
        ),
    );

    expect(pairOutcomeOf(first)).toBe('win');
    expect(pairOutcomeOf(second)).toBe('tie');
    expect(
      pairOutcomeOf(concludedAll(judging('replay_2')).outcome().entries),
    ).toBeNull();
  });
});
