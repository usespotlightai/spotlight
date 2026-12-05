import {
  type ClaimRef,
  claimSelectionOf,
} from '@replays/domain/services/claim-change-selection';
import type { RejudgedReading } from '@replays/domain/services/rejudged-calibration';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { describe, expect, it } from 'vitest';

const STANDARD = CalibrationStandard.of({});

const DOCS: ClaimRef = {
  claim: 'The change updates the docs that describe the changed endpoint.',
  change: 'add',
};

const REBASE: ClaimRef = {
  claim: 'The branch is rebased on the latest main before hand-off.',
  change: 'add',
};

// tp-a Implementation, as in qa-tidepool#538: one accepted task, nine sent back.
const figures = (accepted: number, sentBack: number, discordant = 0) =>
  figuresOf({
    runs: 2,
    succeeded: accepted,
    uncorrectedTasks: 1,
    sentBackRuns: 18,
    sentBackSucceeded: sentBack,
    sentBackTasks: 9,
    pairedTasks: 10,
    discordantTasks: discordant,
  });

const BEFORE = figures(2, 16);

const readingOf =
  (after: (changes: readonly ClaimRef[]) => ReturnType<typeof figures>) =>
  (changes: readonly ClaimRef[]): RejudgedReading => ({
    before: BEFORE,
    after: after(changes),
  });

const has = (changes: readonly ClaimRef[], ref: ClaimRef): boolean =>
  changes.some((each) => each.claim === ref.claim);

describe('the changes a judge proposal takes (DOP-67)', () => {
  it('leaves out a claim that fails work people accepted, even on a side too thin to decide on, and takes the one that helps alone', () => {
    const selection = claimSelectionOf(
      [DOCS, REBASE],
      readingOf((changes) =>
        figures(has(changes, REBASE) ? 0 : 2, changes.length > 0 ? 0 : 16),
      ),
      STANDARD,
    );

    expect(selection.taken).toEqual([DOCS]);
    expect(selection.reading.after).toEqual(figures(2, 0));
    expect(
      selection.effects.map((each) => [each.claim, each.taken, each.after]),
    ).toEqual([
      [DOCS.claim, true, figures(2, 0)],
      [REBASE.claim, false, figures(0, 0)],
    ]);
  });

  it('leaves out a change that helps alone but reads worse with those taken before it', () => {
    const selection = claimSelectionOf(
      [DOCS, REBASE],
      readingOf((changes) =>
        changes.length === 2 ? figures(2, 3) : figures(2, 2),
      ),
      STANDARD,
    );

    expect(selection.taken).toEqual([DOCS]);
    expect(selection.effects.map((each) => each.taken)).toEqual([true, false]);
  });

  it('takes nothing, and reads every change together, when none helps without harm', () => {
    const selection = claimSelectionOf(
      [REBASE],
      readingOf(() => figures(0, 0)),
      STANDARD,
    );

    expect(selection.taken).toEqual([]);
    expect(selection.reading.after).toEqual(figures(0, 0));
  });
});

const FINDINGS: ClaimRef = {
  claim: 'The note lists each finding with its severity, its file and line.',
  change: 'tighten',
};

const PRODUCTION: ClaimRef = {
  claim: 'The note says how the team will know when the change fails.',
  change: 'tighten',
};

// tp-a Code Review: the judge agreed with itself on 43 of 57 runs judged twice.
const agreement = (
  agreed: number,
  flipsBefore: number,
  flipsAfter: number,
) => ({
  before: { compared: 57, agreed: 43 },
  after: { compared: 57, agreed },
  flips: { before: flipsBefore, after: flipsAfter },
});

describe('rewrites of claims the judge marks differently twice (DOP-71)', () => {
  it('takes each rewrite that flips less and makes no side worse, and leaves out one that fails accepted work', () => {
    const selection = claimSelectionOf(
      [FINDINGS, PRODUCTION],
      (changes) => ({
        before: BEFORE,
        after: has(changes, PRODUCTION) ? figures(0, 16) : BEFORE,
        agreement: has(changes, PRODUCTION)
          ? agreement(47, changes.length + 3, changes.length - 1)
          : agreement(46, 5, 1),
      }),
      STANDARD,
    );

    expect(selection.taken).toEqual([FINDINGS]);
    expect(selection.reading.agreement?.after).toEqual({
      compared: 57,
      agreed: 46,
    });
    expect(
      selection.effects.map((each) => [
        each.claim,
        each.taken,
        each.agreement?.flips,
      ]),
    ).toEqual([
      [FINDINGS.claim, true, { before: 5, after: 1 }],
      [PRODUCTION.claim, false, { before: 4, after: 0 }],
    ]);
  });

  it('takes rewrites that only together make the judge agree with itself more often', () => {
    const selection = claimSelectionOf(
      [FINDINGS, PRODUCTION],
      (changes) => ({
        before: BEFORE,
        after: BEFORE,
        agreement: agreement(changes.length === 2 ? 45 : 43, 4, 2),
      }),
      STANDARD,
    );

    expect(selection.taken).toEqual([FINDINGS, PRODUCTION]);
  });

  it('keeps an added claim and drops rewrites that, together, do not raise how often the judge agrees with itself', () => {
    const selection = claimSelectionOf(
      [DOCS, FINDINGS],
      (changes) => ({
        before: BEFORE,
        after: has(changes, DOCS) ? figures(2, 0) : BEFORE,
        agreement: agreement(43, 5, has(changes, FINDINGS) ? 3 : 5),
      }),
      STANDARD,
    );

    expect(selection.taken).toEqual([DOCS]);
    expect(selection.effects.map((each) => each.taken)).toEqual([true, false]);
  });

  it('keeps an added claim and drops a rewrite when no run came back marked twice', () => {
    const none = {
      before: { compared: 0, agreed: 0 },
      after: { compared: 0, agreed: 0 },
      flips: { before: 0, after: 0 },
    };
    const selection = claimSelectionOf(
      [DOCS, FINDINGS],
      (changes) => ({
        before: BEFORE,
        after: has(changes, DOCS) ? figures(2, 0) : BEFORE,
        agreement: none,
      }),
      STANDARD,
    );

    expect(selection.taken).toEqual([DOCS]);
  });

  it('reads no rewrite as steadier without marks of it twice', () => {
    const selection = claimSelectionOf(
      [FINDINGS],
      () => ({ before: BEFORE, after: BEFORE, agreement: null }),
      STANDARD,
    );

    expect(selection.taken).toEqual([]);
  });
});
