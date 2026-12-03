import type {
  CheckTally,
  HistoryCheck,
} from '@maintenance/domain/value-objects/history-check';
import type { PatternSource } from '@maintenance/domain/value-objects/pattern-source';

/**
 * What Spotlight can show, before a maintenance fix merges, about whether it removes its pattern's cause.
 * - proved: a History check on the head caught at least one correction, and missed none.
 * - missed: a History check on the head missed a correction: the mistake still gets through.
 * - too-wide: a History check on the head flags the corrected code too, so it does not tell the mistake apart.
 * - not-checked: no History check ran on the head: none at all, one on another commit, or one on uncommitted changes.
 * - nothing-checkable: the History check on the head could check no correction, so it shows nothing either way.
 * - after-config-apply: a usage pattern whose fix changes the line's station config; the runs show it only once a person applies it.
 * - after-settling: a usage pattern; its detector shows it once the station's runs after the merge stop showing the pattern.
 */
export const FIX_PROOF_KINDS = [
  'proved',
  'missed',
  'too-wide',
  'not-checked',
  'nothing-checkable',
  'after-config-apply',
  'after-settling',
] as const;

export type FixProofKind = (typeof FIX_PROOF_KINDS)[number];

/** How GitHub shows the verdict on the head: a pass, a failure, or neither. */
export type FixProofConclusion = 'success' | 'failure' | 'neutral';

export interface FixProof {
  readonly kind: FixProofKind;
  // The History check's tally, for a verdict from a check on the head.
  readonly tally: CheckTally | null;
  // The commit the last History check ran on, for a not-checked verdict whose check ran on another commit.
  readonly checkedCommit: string | null;
  readonly changesConfig: boolean;
}

const CONCLUSIONS: Readonly<Record<FixProofKind, FixProofConclusion>> = {
  proved: 'success',
  missed: 'failure',
  'too-wide': 'failure',
  'not-checked': 'failure',
  'nothing-checkable': 'neutral',
  'after-config-apply': 'neutral',
  'after-settling': 'neutral',
};

export const conclusionOf = (kind: FixProofKind): FixProofConclusion =>
  CONCLUSIONS[kind];

const fromCheck = (check: HistoryCheck): FixProofKind => {
  const { caught, missed, tooWide } = check.tally;

  if (missed > 0) {
    return 'missed';
  }

  if (tooWide > 0) {
    return 'too-wide';
  }

  return caught > 0 ? 'proved' : 'nothing-checkable';
};

/**
 * The verdict on the head of a pull request of a maintenance fix, from what Spotlight already has: the pattern's History check, and whether the pull request changes the line's station config. CI and a review show that the change works, not that it removes the cause; a check that checked nothing never counts as a pass.
 */
export const fixProofOf = (input: {
  source: PatternSource;
  check: HistoryCheck | null;
  repository: string;
  head: string;
  changesConfig: boolean;
}): FixProof => {
  const { check, changesConfig } = input;

  if (input.source === 'usage') {
    return {
      kind: changesConfig ? 'after-config-apply' : 'after-settling',
      tally: null,
      checkedCommit: null,
      changesConfig,
    };
  }

  const commit = check?.commitIn(input.repository) ?? null;

  if (!check || commit !== input.head) {
    return {
      kind: 'not-checked',
      tally: null,
      checkedCommit: commit,
      changesConfig,
    };
  }

  return {
    kind: fromCheck(check),
    tally: check.tally,
    checkedCommit: commit,
    changesConfig,
  };
};

const sameTally = (one: CheckTally | null, other: CheckTally | null): boolean =>
  one === null || other === null
    ? one === other
    : one.caught === other.caught &&
      one.missed === other.missed &&
      one.tooWide === other.tooWide &&
      one.notCheckable === other.notCheckable;

export const sameFixProof = (one: FixProof, other: FixProof): boolean =>
  one.kind === other.kind &&
  one.checkedCommit === other.checkedCommit &&
  one.changesConfig === other.changesConfig &&
  sameTally(one.tally, other.tally);

/** The name of the check that Spotlight posts on the head of a maintenance fix. */
export const FIX_PROOF_CHECK = 'Spotlight: fix removes the cause';

const SHORT = 7;

const shortOf = (commit: string): string => commit.slice(0, SHORT);

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

const notCheckableOf = (tally: CheckTally): string =>
  tally.notCheckable > 0
    ? ` ${plural(tally.notCheckable, 'correction', 'corrections')} could not be checked.`
    : '';

const CONFIG_NOTE =
  'It changes the line’s station config, which reaches the runs only once a person applies the Terraform. Spotlight checks that the station’s runs take it after the merge.';

/** The title and summary of the verdict, for the check on GitHub and the note on the task. */
export const fixProofReport = (
  proof: FixProof,
  head: string,
): { title: string; summary: string } => {
  const at = shortOf(head);
  const tally = proof.tally;
  const report = ((): { title: string; summary: string } => {
    switch (proof.kind) {
      case 'proved':
        return {
          title: 'The History check catches the pattern on this commit',
          summary: `\`spotlight maintenance check\` ran on ${at}: it caught ${plural(tally?.caught ?? 0, 'correction', 'corrections')} of the pattern and missed none.${tally ? notCheckableOf(tally) : ''}`,
        };
      case 'missed':
        return {
          title: 'The History check misses the pattern on this commit',
          summary: `\`spotlight maintenance check\` ran on ${at} and missed ${plural(tally?.missed ?? 0, 'correction', 'corrections')}: the mistake still gets through. A fix that removes the cause catches every checkable correction.`,
        };
      case 'too-wide':
        return {
          title: 'The History check flags the corrected code too',
          summary: `\`spotlight maintenance check\` ran on ${at} and flagged ${plural(tally?.tooWide ?? 0, 'correction', 'corrections')} after it was corrected too, so it does not tell the mistake apart. Narrow the check so that only the mistake fails it.`,
        };
      case 'not-checked':
        return {
          title: 'No History check ran on this commit',
          summary: `${
            proof.checkedCommit !== null
              ? `The last \`spotlight maintenance check\` ran on ${shortOf(proof.checkedCommit)}, not on ${at}.`
              : `No \`spotlight maintenance check\` ran on ${at}, or it ran on uncommitted changes or with --overlay.`
          } Nothing shows that this fix removes the pattern’s cause: commit the fix, run the check, and push.`,
        };
      case 'nothing-checkable':
        return {
          title: 'Not shown: the History check could check no correction',
          summary: `\`spotlight maintenance check\` ran on ${at}, but none of the pattern’s corrections could be checked${tally ? ` (${plural(tally.notCheckable, 'correction', 'corrections')} not checkable)` : ''}. This does not show that the fix works. A person decides whether it removes the cause before it merges.`,
        };
      case 'after-config-apply':
        return {
          title: 'Shown after the merge: the station takes the new config',
          summary:
            'This pattern comes from the runs, so nothing can replay it before the merge. Its detector shows whether the fix works once the station’s runs use the new config and stop showing the pattern.',
        };
      case 'after-settling':
        return {
          title: 'Shown after the merge: the detector settles',
          summary:
            'This pattern comes from the runs, so nothing can replay it before the merge. Its detector shows whether the fix works once the station’s runs after the merge stop showing the pattern. CI and a review show that the change works, not that it removes the cause.',
        };
    }
  })();

  return proof.changesConfig && proof.kind !== 'after-config-apply'
    ? { ...report, summary: `${report.summary}\n\n${CONFIG_NOTE}` }
    : report;
};
