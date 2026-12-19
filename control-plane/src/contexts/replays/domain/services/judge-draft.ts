import type {
  AddedClaim,
  LoosenedClaim,
  ThemeRef,
} from '@replays/domain/aggregates/judge-proposal.aggregate';
import { loosenedClaimOf } from '@replays/domain/services/judge-claim-loosening';
import {
  type CorrectionTheme,
  claimCovers,
  enforcementOf,
  isRecurring,
  leftOutClaimOf,
} from '@replays/domain/services/judge-claim-themes';
import type {
  CalibrationShortfall,
  ClaimMiss,
} from '@replays/domain/services/replay-calibration';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// The judge's reasons a draft quotes, the most given first.
const MOST_REASONS = 3;

// Passed sent-back runs on tasks a theme corrects, at least, and their share of the passed runs, before a draft offers its claim.
const MIN_CORRECTED = 2;
const MIN_CORRECTED_SHARE = 0.2;

// Accepted runs that fail a claim, at least, and their share of the replays of accepted work, before a draft limits it: one run shows nothing.
const MIN_FAILED = 3;
const MIN_FAILED_SHARE = 0.2;

// A first run people sent back whose own work the judge passed.
interface PassedSentBackRun {
  readonly run: RunId;
  readonly taskId: string;
}

// A first run people accepted whose replay failed a claim, with what the judge said about that claim.
export interface FailedAcceptedRun {
  readonly run: RunId;
  readonly endedAt: Date;
  readonly reasons: readonly string[];
}

// The judge passes work people sent back: which runs, what people corrected them for, and a claim for it.
export interface SentBackDraft<Theme extends CorrectionTheme> {
  readonly passed: readonly RunId[];
  readonly theme: Theme | null;
  // Of the passed runs, those on a task the theme corrects.
  readonly corrected: number;
  // Null where a claim of the judge already checks the theme, too few passed runs show it, or its summary names no work left out.
  readonly claim: string | null;
}

// The judge fails work people accepted on a claim: the claim limited to where the task asks for it.
export interface AcceptedDraft {
  readonly claim: string;
  readonly rewrite: string;
  readonly failed: readonly RunId[];
  readonly reasons: readonly string[];
}

export interface JudgeDraft<Theme extends CorrectionTheme> {
  readonly sentBack: SentBackDraft<Theme> | null;
  readonly accepted: AcceptedDraft | null;
}

export interface JudgeDraftInput<Theme extends CorrectionTheme> {
  readonly shortfalls: readonly CalibrationShortfall[];
  readonly claims: readonly string[];
  readonly mustHold: readonly string[];
  // Replays of accepted work the reading counts.
  readonly acceptedRuns: number;
  readonly themes: readonly Theme[];
  readonly passed: readonly PassedSentBackRun[];
  // The claims replays of accepted work failed most, as the reading names them.
  readonly missed: readonly ClaimMiss[];
  readonly failingOf: (claim: string) => readonly FailedAcceptedRun[];
}

const correctedOf = (
  theme: CorrectionTheme,
  passed: readonly PassedSentBackRun[],
): number => {
  const tasks = new Set(theme.corrections.map((each) => each.taskId));

  return passed.filter((each) => tasks.has(each.taskId)).length;
};

// The theme that corrects the most passed runs' tasks, the most corrected on a tie; null where none corrects one.
const themeOf = <Theme extends CorrectionTheme>(
  themes: readonly Theme[],
  passed: readonly PassedSentBackRun[],
): Theme | null =>
  firstOf(
    themes
      .filter((each) => correctedOf(each, passed) > 0)
      .sort(
        (one, other) =>
          correctedOf(other, passed) - correctedOf(one, passed) ||
          other.corrections.length - one.corrections.length,
      ),
  ) ?? null;

// A claim for a recurring theme that enough passed runs show, that no claim checks yet, and whose summary names the work left out.
const claimOf = (
  theme: CorrectionTheme | null,
  corrected: number,
  passed: number,
  claims: readonly string[],
): string | null =>
  theme === null ||
  corrected < MIN_CORRECTED ||
  corrected / passed < MIN_CORRECTED_SHARE ||
  !isRecurring(theme) ||
  claims.some((each) => claimCovers(each, theme.summary))
    ? null
    : leftOutClaimOf(theme.summary);

const sentBackDraftOf = <Theme extends CorrectionTheme>({
  claims,
  themes,
  passed,
}: JudgeDraftInput<Theme>): SentBackDraft<Theme> | null => {
  if (passed.length === 0) {
    return null;
  }

  const theme = themeOf(themes, passed);
  const corrected = theme ? correctedOf(theme, passed) : 0;

  return {
    passed: passed.map((each) => each.run),
    theme,
    corrected,
    claim: claimOf(theme, corrected, passed.length, claims),
  };
};

const reasonsOf = (
  failing: readonly FailedAcceptedRun[],
): readonly string[] => {
  const given = new Map<string, number>();

  for (const reason of failing.flatMap((each) => [...new Set(each.reasons)])) {
    given.set(reason, (given.get(reason) ?? 0) + 1);
  }

  return [...given]
    .sort(([, one], [, other]) => other - one)
    .slice(0, MOST_REASONS)
    .map(([reason]) => reason);
};

// Enough accepted runs fail the claim to show it is stricter than the team.
const failsEnough = (failed: number, acceptedRuns: number): boolean =>
  failed >= MIN_FAILED &&
  acceptedRuns > 0 &&
  failed / acceptedRuns >= MIN_FAILED_SHARE;

// The claim accepted work fails most that need not hold and the team does not enforce, limited to the task; its evidence is the judge's own reasons on that work.
const acceptedDraftOf = <Theme extends CorrectionTheme>({
  claims,
  mustHold,
  acceptedRuns,
  themes,
  missed,
  failingOf,
}: JudgeDraftInput<Theme>): AcceptedDraft | null => {
  for (const miss of missed.filter(
    (each) =>
      claims.includes(each.claim) &&
      !each.mustHold &&
      !mustHold.includes(each.claim),
  )) {
    const failing = failingOf(miss.claim);
    const rewrite = loosenedClaimOf(miss.claim);

    if (
      failsEnough(failing.length, acceptedRuns) &&
      rewrite !== null &&
      !claims.includes(rewrite) &&
      !enforcementOf(
        miss.claim,
        themes,
        failing.map((each) => each.endedAt),
      ).keep
    ) {
      return {
        claim: miss.claim,
        rewrite,
        failed: failing.map((each) => each.run),
        reasons: reasonsOf(failing),
      };
    }
  }

  return null;
};

/**
 * What a person can take instead of a judge search when replays do not track
 * live runs (R11-P2-93, R11-P2-97): for a judge that passes work people sent
 * back, those runs, what people corrected them for and a claim that checks it;
 * for one that only fails work people accepted, the claim it fails most,
 * limited to where the task asks for it. Neither is proved on replays.
 */
export const judgeDraftOf = <Theme extends CorrectionTheme>(
  input: JudgeDraftInput<Theme>,
): JudgeDraft<Theme> => ({
  sentBack: input.shortfalls.includes('sent-back')
    ? sentBackDraftOf(input)
    : null,
  // A judge that also passes work people sent back is not too strict: loosening it would pass more of that work.
  accepted:
    input.shortfalls.includes('success') &&
    !input.shortfalls.includes('sent-back')
      ? acceptedDraftOf(input)
      : null,
});

// Whether the draft changes a claim for this shortfall, in place of the fix by hand.
export const draftsShortfall = (
  draft: JudgeDraft<CorrectionTheme>,
  shortfall: 'success' | 'sent-back',
): boolean =>
  shortfall === 'sent-back'
    ? (draft.sentBack?.claim ?? null) !== null
    : draft.accepted !== null;

// Whether the draft changes a claim a person can take.
export const draftsChange = (draft: JudgeDraft<CorrectionTheme>): boolean =>
  draftsShortfall(draft, 'sent-back') || draftsShortfall(draft, 'success');

// What a proposal records of the theme a claim comes from.
export const themeRefOf = (theme: CorrectionTheme): ThemeRef => ({
  key: theme.key,
  summary: theme.summary,
  corrections: theme.corrections.length,
  tasks: new Set(theme.corrections.map((each) => each.taskId)).size,
});

// The claim changes a person takes with the draft. A send-back reason is a deal-breaker: its claim must hold whatever the threshold.
export const draftChanges = (
  draft: JudgeDraft<CorrectionTheme>,
): {
  readonly added: readonly AddedClaim[];
  readonly loosened: readonly LoosenedClaim[];
} => {
  const { sentBack, accepted } = draft;
  const claim = sentBack?.claim ?? null;
  const theme = sentBack?.theme ?? null;

  return {
    added:
      claim !== null && theme !== null
        ? [{ claim, themes: [themeRefOf(theme)], mustHold: true }]
        : [],
    loosened: accepted
      ? [
          {
            claim: accepted.claim,
            rewrite: accepted.rewrite,
            failed: accepted.failed.length,
            reasons: accepted.reasons,
          },
        ]
      : [],
  };
};
