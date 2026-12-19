import type {
  AddedClaim,
  RewordedClaim,
  ThemeRef,
} from '@replays/domain/aggregates/judge-proposal.aggregate';
import { loosenedClaimOf } from '@replays/domain/services/judge-claim-loosening';
import {
  type CorrectionTheme,
  claimCovers,
  claimOfTheme,
  enforcementOf,
  missingClaimsOf,
} from '@replays/domain/services/judge-claim-themes';
import type {
  CalibrationShortfall,
  ClaimMiss,
} from '@replays/domain/services/replay-calibration';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// The judge's reasons a draft quotes, the most given first.
const MOST_REASONS = 3;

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
  // Null where a claim of the judge already checks the theme.
  readonly claim: string | null;
}

// The judge fails work people accepted on a claim: a rewording that holds only where the task asks for it.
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

// The theme that corrects the most passed runs' tasks, the most corrected on a tie; with none, the first recurring one no claim checks.
const themeOf = <Theme extends CorrectionTheme>(
  themes: readonly Theme[],
  claims: readonly string[],
  passed: readonly PassedSentBackRun[],
): Theme | null => {
  const matched = firstOf(
    themes
      .filter((each) => correctedOf(each, passed) > 0)
      .sort(
        (one, other) =>
          correctedOf(other, passed) - correctedOf(one, passed) ||
          other.corrections.length - one.corrections.length,
      ),
  );
  const missing = firstOf(missingClaimsOf(themes, claims))?.themes[0];

  return matched ?? themes.find((each) => each.key === missing?.key) ?? null;
};

const sentBackDraftOf = <Theme extends CorrectionTheme>({
  claims,
  themes,
  passed,
}: JudgeDraftInput<Theme>): SentBackDraft<Theme> | null => {
  const theme = themeOf(themes, claims, passed);

  if (passed.length === 0 && theme === null) {
    return null;
  }

  const checked =
    theme !== null && claims.some((each) => claimCovers(each, theme.summary));

  return {
    passed: passed.map((each) => each.run),
    theme,
    corrected: theme ? correctedOf(theme, passed) : 0,
    claim: theme === null || checked ? null : claimOfTheme(theme.summary),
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

// The claim accepted work fails most that the team does not enforce, reworded; its evidence is the judge's own reasons on that work.
const acceptedDraftOf = <Theme extends CorrectionTheme>({
  claims,
  themes,
  missed,
  failingOf,
}: JudgeDraftInput<Theme>): AcceptedDraft | null => {
  for (const miss of missed.filter((each) => claims.includes(each.claim))) {
    const failing = failingOf(miss.claim);
    const rewrite = loosenedClaimOf(miss.claim);

    if (
      failing.length > 0 &&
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
 * for one that fails work people accepted, a rewording of the claim it fails
 * most. Neither is proved on replays.
 */
export const judgeDraftOf = <Theme extends CorrectionTheme>(
  input: JudgeDraftInput<Theme>,
): JudgeDraft<Theme> => ({
  sentBack: input.shortfalls.includes('sent-back')
    ? sentBackDraftOf(input)
    : null,
  accepted: input.shortfalls.includes('success')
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
export const draftedChangesOf = (
  draft: JudgeDraft<CorrectionTheme>,
): {
  readonly added: readonly AddedClaim[];
  readonly reworded: readonly RewordedClaim[];
} => {
  const { sentBack, accepted } = draft;
  const claim = sentBack?.claim ?? null;
  const theme = sentBack?.theme ?? null;

  return {
    added:
      claim !== null && theme !== null
        ? [{ claim, themes: [themeRefOf(theme)], mustHold: true }]
        : [],
    reworded: accepted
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
