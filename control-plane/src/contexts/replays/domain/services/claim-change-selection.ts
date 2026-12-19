import {
  agreementNoWorse,
  agreesNoLess,
  raisesSelfAgreement,
  type SelfAgreementReading,
  steadier,
} from '@replays/domain/services/judge-self-agreement';
import {
  noSideClearlyWorse,
  noSideWorse,
  type RejudgedReading,
  readingMoveOf,
} from '@replays/domain/services/rejudged-calibration';
import type { CalibrationFigures } from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';

// loosen: a claim a person's draft limits to where the task asks for it, never proved on replays (R11-P2-97).
export interface ClaimRef {
  readonly claim: string;
  readonly change: 'add' | 'harden' | 'remove' | 'tighten' | 'loosen';
}

// What one change does to the reading on its own, and whether the proposal takes it.
export interface ClaimEffect extends ClaimRef {
  readonly after: CalibrationFigures;
  readonly taken: boolean;
  // How often the judge agrees with itself with the change; null where it was not read twice.
  readonly agreement?: SelfAgreementReading | null;
}

// The two-way reading, and the judge's agreement with itself where the changes were marked twice.
export interface ProvenReading extends RejudgedReading {
  readonly agreement?: SelfAgreementReading | null;
}

export interface ClaimSelection {
  readonly effects: readonly ClaimEffect[];
  readonly taken: readonly ClaimRef[];
  // With the taken changes; with every change when none is taken.
  readonly reading: ProvenReading;
}

export const sameRef = (one: ClaimRef, other: ClaimRef): boolean =>
  one.claim === other.claim && one.change === other.change;

const tightens = (change: ClaimRef): boolean => change.change === 'tighten';

/**
 * Toward live, and on the side each change is for: added and must-hold claims
 * fail more sent-back work, removed ones pass more accepted work. Read with
 * rewrites, a side may move within its sampling error.
 */
const movesTowardLiveWith = (
  changes: readonly ClaimRef[],
  reading: RejudgedReading,
  standard: CalibrationStandard,
  withRewrites: boolean,
): boolean => {
  const move = readingMoveOf(reading.before, reading.after, standard);

  return (
    changes.length > 0 &&
    (withRewrites
      ? move.improves &&
        noSideClearlyWorse(reading.before, reading.after, standard)
      : move.toward) &&
    (!changes.some((each) => each.change !== 'remove') ||
      move.sentBackBetter) &&
    (!changes.some((each) => each.change === 'remove') || move.acceptedBetter)
  );
};

// A rewrite makes no side of the two-way reading clearly worse, and its claim flips less; any other change moves the reading toward live.
const fits = (
  changes: readonly ClaimRef[],
  reading: ProvenReading,
  standard: CalibrationStandard,
): boolean => {
  const others = changes.filter((each) => !tightens(each));
  const agreement = reading.agreement ?? null;

  return (
    changes.length > 0 &&
    (others.length > 0
      ? movesTowardLiveWith(
          others,
          reading,
          standard,
          others.length < changes.length,
        )
      : noSideClearlyWorse(reading.before, reading.after, standard)) &&
    (agreement === null
      ? !changes.some(tightens)
      : changes.some(tightens)
        ? steadier(agreement)
        : agreesNoLess(agreement))
  );
};

/**
 * Whether a proposal of these changes goes ahead: each part fits, and where it
 * rewrites claims, the judge gives the same verdict twice more often.
 */
export const provesWith = (
  changes: readonly ClaimRef[],
  reading: ProvenReading,
  standard: CalibrationStandard,
): boolean =>
  fits(changes, reading, standard) &&
  (!changes.some(tightens) ||
    (!!reading.agreement && raisesSelfAgreement(reading.agreement)));

/**
 * The changes a proposal takes: each helps on its own and makes no side worse,
 * and each taken one leaves the reading of those taken before it no worse; a
 * rewrite only no clearly worse, beyond sampling error.
 * Changes are tried in the proposal's order: adds, then must-holds, then
 * removals, then rewrites. Rewrites are kept only if, together, they raise how
 * often the judge agrees with itself.
 */
export const claimSelectionOf = (
  changes: readonly ClaimRef[],
  readingOf: (changes: readonly ClaimRef[]) => ProvenReading,
  standard: CalibrationStandard,
): ClaimSelection => {
  const alone = changes.map((change) => ({
    change,
    reading: readingOf([change]),
  }));
  let taken: ClaimRef[] = [];
  let current: ProvenReading | null = null;

  for (const { change, reading } of alone) {
    if (!fits([change], reading, standard)) {
      continue;
    }

    const trial = [...taken, change];
    const read = taken.length === 0 ? reading : readingOf(trial);

    if (
      fits(trial, read, standard) &&
      (current === null ||
        ((tightens(change) ? noSideClearlyWorse : noSideWorse)(
          current.after,
          read.after,
          standard,
        ) &&
          (!current.agreement ||
            !read.agreement ||
            agreementNoWorse(current.agreement, read.agreement))))
    ) {
      taken.push(change);
      current = read;
    }
  }

  if (current && !provesWith(taken, current, standard)) {
    taken = taken.filter((each) => !tightens(each));
    current = taken.length > 0 ? readingOf(taken) : null;
  }

  return {
    effects: alone.map(({ change, reading }) => ({
      ...change,
      after: reading.after,
      agreement: reading.agreement ?? null,
      taken: taken.some((each) => sameRef(each, change)),
    })),
    taken,
    reading: current ?? readingOf(changes),
  };
};
