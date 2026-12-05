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

describe('JudgeVerdict with must-hold claims (DOP-66)', () => {
  const of = (
    claimResults: boolean[],
    mustHold: string[],
    passThreshold = 0.8,
    reasons: { text: string; claim: number | null }[] = [],
  ) =>
    JudgeVerdict.of({
      reference: true,
      claimResults,
      claims: claimResults.map((_, at) => `Claim ${at}.`),
      passThreshold,
      mustHold,
      model: 'judge/model',
      reasons: reasons.map((each) => ({ ...each, steps: [], hunks: [] })),
      guidance: null,
    });

  it('fails a run that fails a must-hold claim, though the others reach the threshold', () => {
    const met = [false, true, true, true, true, true];

    expect(of(met, []).passes).toBe(true);
    expect(of(met, ['Claim 0.']).passes).toBe(false);
    expect(of(met, ['Claim 0.']).failedMustHold).toEqual(['Claim 0.']);
  });

  it('reads the threshold on the other claims once every must-hold claim is met', () => {
    expect(of([true, true, true, true, false], ['Claim 0.'], 0.75).passes).toBe(
      true,
    );
    expect(
      of([true, true, true, false, false], ['Claim 0.'], 0.75).passes,
    ).toBe(false);
  });

  it('names the must-hold claim it failed first among its reasons', () => {
    const verdict = of([false, false, true, true, true], ['Claim 0.'], 0.5, [
      { text: 'No CHANGELOG line.', claim: 0 },
      { text: 'Scope crept.', claim: 1 },
    ]);

    expect(verdict.reasonsAgainst.map((each) => each.text)).toEqual([
      'failed must-hold claim: “Claim 0.”',
      'No CHANGELOG line.',
      'Scope crept.',
    ]);
    expect(
      of([false, true], ['Claim 0.']).reasonsAgainst.map((each) => each.text),
    ).toEqual(['failed must-hold claim: “Claim 0.”']);
  });

  it('takes as must-hold only claims it marks, and tells verdicts apart by them', () => {
    expect(() => of([true], ['Claim 9.'])).toThrow(InvalidReplayError);
    expect(of([true, false], []).equals(of([true, false], ['Claim 1.']))).toBe(
      false,
    );
  });
});
