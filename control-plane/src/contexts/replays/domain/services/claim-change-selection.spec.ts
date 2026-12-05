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
