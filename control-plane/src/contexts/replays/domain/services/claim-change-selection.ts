import {
  noSideWorse,
  type RejudgedReading,
  readingMoveOf,
} from '@replays/domain/services/rejudged-calibration';
import type { CalibrationFigures } from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';

export interface ClaimRef {
  readonly claim: string;
  readonly change: 'add' | 'harden' | 'remove';
}

// What one change does to the reading on its own, and whether the proposal takes it.
export interface ClaimEffect extends ClaimRef {
  readonly after: CalibrationFigures;
  readonly taken: boolean;
}

export interface ClaimSelection {
  readonly effects: readonly ClaimEffect[];
  readonly taken: readonly ClaimRef[];
  // With the taken changes; with every change when none is taken.
  readonly reading: RejudgedReading;
}

export const sameRef = (one: ClaimRef, other: ClaimRef): boolean =>
  one.claim === other.claim && one.change === other.change;

/**
 * Toward live, and on the side each change is for: added and must-hold claims
 * fail more sent-back work, removed ones pass more accepted work.
 */
export const movesTowardLiveWith = (
  changes: readonly ClaimRef[],
  reading: RejudgedReading,
  standard: CalibrationStandard,
): boolean => {
  const move = readingMoveOf(reading.before, reading.after, standard);

  return (
    changes.length > 0 &&
    move.toward &&
    (!changes.some((each) => each.change !== 'remove') ||
      move.sentBackBetter) &&
    (!changes.some((each) => each.change === 'remove') || move.acceptedBetter)
  );
};

/**
 * The changes a proposal takes: each helps on its own and makes no side worse,
 * and each taken one leaves the reading of those taken before it no worse.
 * Changes are tried in the proposal's order: adds, then must-holds, then removals.
 */
export const claimSelectionOf = (
  changes: readonly ClaimRef[],
  readingOf: (changes: readonly ClaimRef[]) => RejudgedReading,
  standard: CalibrationStandard,
): ClaimSelection => {
  const alone = changes.map((change) => ({
    change,
    reading: readingOf([change]),
  }));
  const taken: ClaimRef[] = [];
  let current: RejudgedReading | null = null;

  for (const { change, reading } of alone) {
    if (!movesTowardLiveWith([change], reading, standard)) {
      continue;
    }

    const trial = [...taken, change];
    const read = taken.length === 0 ? reading : readingOf(trial);

    if (
      movesTowardLiveWith(trial, read, standard) &&
      (current === null || noSideWorse(current.after, read.after, standard))
    ) {
      taken.push(change);
      current = read;
    }
  }

  return {
    effects: alone.map(({ change, reading }) => ({
      ...change,
      after: reading.after,
      taken: taken.some((each) => sameRef(each, change)),
    })),
    taken,
    reading: current ?? readingOf(changes),
  };
};
