import { InvalidReplayError } from '@replays/domain/exceptions/invalid-replay.error';
import { pairVerdictOf } from '@replays/domain/replays.fake-spec';
import {
  EntryPairing,
  PairVerdict,
} from '@replays/domain/value-objects/entry-pairing.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const OTHER = RunId.of('baseline_run_0');

const verdict = pairVerdictOf;

describe('PairVerdict', () => {
  it('reads the verdict from the candidate’s side: a win, a loss or a tie, and a reason written without steps as citing none', () => {
    expect(verdict('win').outcome).toBe('win');
    expect(verdict('loss').outcome).toBe('loss');
    expect(verdict('tie').outcome).toBe('tie');
    expect(verdict('win').passes[0]).toEqual({
      ownShownFirst: true,
      outcome: 'win',
      reasons: [
        {
          text: 'It drains fast.',
          ownHunks: ['a#1'],
          theirHunks: ['b#1'],
          ownSteps: [],
          theirSteps: [],
        },
      ],
    });
    expect(() =>
      PairVerdict.of({ outcome: 'nobody', model: 'm', passes: [] }),
    ).toThrow(InvalidReplayError);
  });

  it('records both passes, one each way round, and is a tie where they disagree', () => {
    const pass = (runShownFirst: boolean, outcome: string) => ({
      ownShownFirst: runShownFirst,
      outcome,
      reasons: [],
    });

    expect(() =>
      PairVerdict.of({
        outcome: 'win',
        model: 'm',
        passes: [pass(true, 'win'), pass(false, 'loss')],
      }),
    ).toThrow(InvalidReplayError);
    expect(() =>
      PairVerdict.of({
        outcome: 'win',
        model: 'm',
        passes: [pass(true, 'win'), pass(true, 'win')],
      }),
    ).toThrow(InvalidReplayError);
    expect(() =>
      PairVerdict.of({
        outcome: 'win',
        model: 'm',
        passes: [pass(true, 'win')],
      }),
    ).toThrow(InvalidReplayError);
    expect(
      PairVerdict.of({
        outcome: 'tie',
        model: 'm',
        passes: [pass(true, 'win'), pass(false, 'loss')],
      }).outcome,
    ).toBe('tie');
  });
});

describe('EntryPairing', () => {
  it('is requested once against one run, then judged or failed, and stays so', () => {
    const requested = EntryPairing.requested(OTHER);
    const judged = requested.judged(verdict('win'));

    expect(requested.pending).toBe(true);
    expect(judged.verdict?.outcome).toBe('win');
    expect(judged.failed('errored')).toBe(judged);
    expect(requested.failed('no-evidence').unpaired).toBe('no-evidence');
    expect(() =>
      EntryPairing.rehydrate({
        otherRunId: OTHER,
        verdict: null,
        unpaired: 'something new',
      }),
    ).toThrow(InvalidReplayError);
    expect(requested.isAgainst(OTHER)).toBe(true);
  });

  it('is never both judged and failed', () => {
    expect(() =>
      EntryPairing.rehydrate({
        otherRunId: OTHER,
        verdict: verdict('tie'),
        unpaired: 'errored',
      }),
    ).toThrow(InvalidReplayError);
  });
});
