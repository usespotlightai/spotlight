import { InvalidReplayError } from '@replays/domain/exceptions/invalid-replay.error';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { describe, expect, it } from 'vitest';

const verdict = (
  reference: boolean,
  claimResults: boolean[] = [],
  passThreshold = 1,
  guidance: string | null = null,
) =>
  JudgeVerdict.of({
    reference,
    claimResults,
    claims: claimResults.map((_, at) => `Claim ${at}.`),
    passThreshold,
    model: 'judge/model',
    reasons: [{ text: 'It retries.', steps: [], hunks: [], claim: null }],
    guidance,
  });

describe('JudgeVerdict', () => {
  it('passes on the reference question alone when the station adds no claims', () => {
    expect(verdict(true).passes).toBe(true);
    expect(verdict(false).passes).toBe(false);
    expect(verdict(true).reasons[0]?.claim).toBeNull();
  });

  it('passes only when the reference question is met and the share of claims met reaches the threshold', () => {
    expect(verdict(true, [true, true, false], 2 / 3).passes).toBe(true);
    expect(verdict(true, [true, false, false], 2 / 3).passes).toBe(false);
    expect(verdict(false, [true, true]).passes).toBe(false);
    expect(verdict(true, [true, false]).claims).toEqual([
      'Claim 0.',
      'Claim 1.',
    ]);
  });

  it('leaves the claims that do not apply out of the share, and passes on the reference alone where none applies', () => {
    const of = (
      reference: boolean,
      claimResults: boolean[],
      inapplicable: number[],
      passThreshold = 1,
    ) =>
      JudgeVerdict.of({
        reference,
        claimResults,
        claims: claimResults.map((_, at) => `Claim ${at}.`),
        passThreshold,
        model: 'judge/model',
        reasons: [],
        guidance: null,
        inapplicable,
      });

    expect(of(true, [true, false, true], [1]).passes).toBe(true);
    expect(of(true, [true, false, true], [1]).value).toBe(1);
    expect(of(true, [true, false, false], [1], 0.5).passes).toBe(true);
    expect(of(true, [true, false, false], [1], 0.6).passes).toBe(false);
    expect(of(true, [false, false], [0, 1]).passes).toBe(true);
    expect(of(false, [false, false], [0, 1]).passes).toBe(false);
    expect(of(true, [true, false], [1, 1]).inapplicable).toEqual([1]);
    expect(of(true, [true, true], [1]).claimResults).toEqual([true, false]);
    expect(() => of(true, [true], [1])).toThrow(InvalidReplayError);
  });

  it('scores the share met of the reference question and the claims together', () => {
    expect(verdict(true, [true, false, true]).value).toBe(0.75);
    expect(verdict(false).value).toBe(0);
  });

  it('keeps what to improve only on a verdict that fails', () => {
    expect(verdict(false, [], 1, 'Finish taken jobs first.').guidance).toBe(
      'Finish taken jobs first.',
    );
    expect(
      verdict(true, [], 1, 'Finish taken jobs first.').guidance,
    ).toBeNull();
    expect(verdict(false).guidance).toBeNull();
  });

  it('marks every claim it names, and takes a pass threshold from 0 to 1 only with claims', () => {
    const base = {
      reference: true,
      model: 'judge/model',
      reasons: [],
      passThreshold: 1,
      claims: ['One.', 'Two.'],
      guidance: null,
    };

    expect(() => JudgeVerdict.of({ ...base, claimResults: [true] })).toThrow(
      InvalidReplayError,
    );
    expect(() =>
      JudgeVerdict.of({
        ...base,
        claimResults: [true, true],
        passThreshold: 2,
      }),
    ).toThrow(InvalidReplayError);
    expect(() =>
      JudgeVerdict.of({
        ...base,
        claims: [],
        claimResults: [],
        passThreshold: 0.5,
      }),
    ).toThrow(InvalidReplayError);
  });
});
