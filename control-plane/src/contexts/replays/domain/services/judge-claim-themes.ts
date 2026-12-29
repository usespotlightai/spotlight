import { startOf } from '@shared-kernel/domain/cut';
import { firstOf } from '@shared-kernel/domain/item-at';
import { joinedAccents } from '@shared-kernel/domain/joined-accents';

// What people send a station's work back for, as a judge claim: a missing claim
// the judge should check, or a claim the team stopped or never enforced.

interface ThemeCorrection {
  readonly taskId: string;
  readonly at: Date;
}

// A recurring correction theme at a station: a correction pattern and its
// corrections of that station's work.
export interface CorrectionTheme {
  readonly key: string;
  readonly summary: string;
  readonly surfaced: boolean;
  readonly corrections: readonly ThemeCorrection[];
}

// As a pattern surfaces: 3 corrections on 2 tasks.
const RECURRING_CORRECTIONS = 3;

const RECURRING_TASKS = 2;

// Enforced: corrections on this many tasks.
const ENFORCING_TASKS = 2;

const COVERED_SHARE = 0.5;

const COVERED_WORDS = 2;

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'had',
  'has',
  'have',
  'in',
  'is',
  'it',
  'its',
  'of',
  'on',
  'or',
  'so',
  'that',
  'the',
  'their',
  'them',
  'they',
  'this',
  'to',
  'was',
  'were',
  'what',
  'when',
  'which',
  'with',
  'without',
  'would',
  'agent',
  'run',
  'change',
  'changes',
  'changed',
  'made',
  'work',
]);

const tasksOf = (theme: CorrectionTheme): number =>
  new Set(theme.corrections.map((each) => each.taskId)).size;

export const isRecurring = (theme: CorrectionTheme): boolean =>
  theme.surfaced ||
  (theme.corrections.length >= RECURRING_CORRECTIONS &&
    tasksOf(theme) >= RECURRING_TASKS);

const stemOf = (word: string): string => {
  for (const ending of ['ing', 'ed', 'es', 's', 'e']) {
    if (word.endsWith(ending) && word.length - ending.length >= 3) {
      return word.slice(0, -ending.length);
    }
  }

  return word;
};

const wordsOf = (text: string): ReadonlySet<string> =>
  new Set(
    joinedAccents(text)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((each) => each.length > 1 && !STOP_WORDS.has(each))
      .map(stemOf),
  );

const sharedWordsOf = (one: string, other: string): number => {
  const words = wordsOf(other);

  return [...wordsOf(one)].filter((each) => words.has(each)).length;
};

// Whether a claim checks what a text names: they share at least two words, and half the words of the shorter one.
export const claimCovers = (claim: string, text: string): boolean => {
  const shared = sharedWordsOf(claim, text);

  return (
    shared >= COVERED_WORDS &&
    shared / Math.min(wordsOf(claim).size, wordsOf(text).size) >= COVERED_SHARE
  );
};

// The judge's own claim that checks a pattern's claim, worded as the judge words it: the same claim, or the one covering the theme the pattern's claim names most; the pattern's claim when none does. The theme grounds the match, so a short generic claim never stands in for it (R11-P1-76).
export const judgeClaimOf = (
  claim: string,
  claims: readonly string[],
  themes: readonly Pick<CorrectionTheme, 'summary'>[],
): string => {
  if (claims.includes(claim)) {
    return claim;
  }

  const summary = firstOf(
    themes
      .map((each) => each.summary)
      .filter((each) => claimCovers(claim, each))
      .sort(
        (one, other) => sharedWordsOf(claim, other) - sharedWordsOf(claim, one),
      ),
  );

  return summary === undefined
    ? claim
    : (firstOf(
        claims
          .filter((each) => claimCovers(each, summary))
          .sort(
            (one, other) =>
              sharedWordsOf(other, summary) - sharedWordsOf(one, summary),
          ),
      ) ?? claim);
};

const PRESENT: Readonly<Record<string, string>> = {
  running: 'runs',
  using: 'uses',
  writing: 'writes',
  making: 'makes',
  fixing: 'fixes',
  pushing: 'pushes',
  checking: 'checks',
};

const PARTICIPLE: Readonly<Record<string, string>> = {
  running: 'run',
  writing: 'written',
  making: 'made',
  putting: 'put',
  setting: 'set',
};

const DOUBLED = /([b-df-hj-np-tv-z])\1$/;

const KEEPS_DOUBLE = /(ss|ll|dd|ff|zz)$/;

// The bare verb of an -ing word: "updating" is "update", "adding" is "add".
const bareOf = (gerund: string): string => {
  const stem = gerund.slice(0, -3);

  if (DOUBLED.test(stem) && !KEEPS_DOUBLE.test(stem)) {
    return stem.slice(0, -1);
  }

  return /[^aeiou][aeiou][bcdfgkmnprstvz]$/.test(stem) &&
    !/(en|er|on|it)$/.test(stem)
    ? `${stem}e`
    : stem;
};

const isGerund = (word: string): boolean =>
  word.length > 5 && word.toLowerCase().endsWith('ing');

const presentOf = (gerund: string): string => {
  const word = gerund.toLowerCase();
  const bare = bareOf(word);

  return (
    PRESENT[word] ?? (/(s|sh|ch|x|z)$/.test(bare) ? `${bare}es` : `${bare}s`)
  );
};

const participleOf = (gerund: string): string => {
  const word = gerund.toLowerCase();
  const bare = bareOf(word);

  return PARTICIPLE[word] ?? (bare.endsWith('e') ? `${bare}d` : `${bare}ed`);
};

const CLAUSE_WORDS = /^(so|because|which|leaving|then)$/i;

// The words up to the end of the clause, keeping a parenthesis whole.
const clauseOf = (text: string): readonly string[] => {
  const words: string[] = [];
  let depth = 0;

  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (depth === 0 && CLAUSE_WORDS.test(word)) {
      break;
    }

    depth += (word.match(/\(/g) ?? []).length;
    depth -= (word.match(/\)/g) ?? []).length;

    if (depth <= 0 && /[,;.]$/.test(word)) {
      words.push(word.slice(0, -1));
      break;
    }

    words.push(word);
  }

  return words;
};

const CUT = 200;

const sentenceOf = (text: string): string => {
  const trimmed = text.trim().replace(/(?<![.\s])[.\s]+$/, '');

  return `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}.`;
};

const namedMistakeOf = (summary: string): string =>
  sentenceOf(
    `The run avoids what this station's work was sent back for: ${startOf(summary, CUT)}`,
  );

// What a summary says was left out: "without adding …".
const WITHOUT = /\bwithout\s+(.*)$/is;

// Also as maintenance words a pattern: "skipped updating …" (R11-P2-93). Only a draft reads these words, so the proven path keeps its claims.
const LEFT_OUT = /\b(?:without|skipped|skipping|omitted|omitting)\s+(.*)$/is;

const HANDS_OFF = /\bhand(ed|s)?[- ]?(off|over)\b/i;

// The claim that what the summary says was left out is done; null where the words name no such work.
const claimOfLeftOut = (summary: string, leftOut: RegExp): string | null => {
  const left = leftOut.exec(summary.trim())?.[1] ?? '';
  const words = clauseOf(left);
  const first = firstOf(words);

  if (first === undefined || words.length < 2 || !isGerund(first)) {
    return null;
  }

  const rest = words.slice(1);
  const branch = /^the branch\b/i.test(summary.trim());
  const verbs = (verb: (gerund: string) => string): string =>
    [first, ...rest]
      .map((each, at) =>
        at === 0 || (isGerund(each) && rest[at - 2] === 'or')
          ? verb(each)
          : each,
      )
      .join(' ')
      .slice(0, CUT);
  const handOff =
    HANDS_OFF.test(summary) && !HANDS_OFF.test(words.join(' '))
      ? ' before hand-off'
      : '';

  return branch
    ? sentenceOf(`The branch is ${verbs(participleOf)}${handOff}`)
    : sentenceOf(`The change ${verbs(presentOf)}${handOff}`);
};

/**
 * A claim in the style of the station's own, from what kept being corrected:
 * "The change was made without adding a CHANGELOG entry" becomes "The change
 * adds a CHANGELOG entry.", and "The branch was handed off without rebasing on
 * the latest main" becomes "The branch is rebased on the latest main before
 * hand-off.". A summary with no "without …" names the mistake instead. Its
 * accents are joined, as Terraform applies it, so the claim that is proved is
 * the one that goes live.
 */
export const claimOfTheme = (summary: string): string => {
  const text = joinedAccents(summary);

  return claimOfLeftOut(text, WITHOUT) ?? namedMistakeOf(text);
};

/**
 * The claim a draft offers for what people sent work back for (R11-P2-93):
 * also from the words maintenance uses, so "The agent skipped updating the API
 * spec" becomes "The change updates the API spec.". Null where the summary
 * names no work left out: a draft offers only a claim that reads as one.
 */
export const leftOutClaimOf = (summary: string): string | null =>
  claimOfLeftOut(joinedAccents(summary), LEFT_OUT);

export interface MissingClaim {
  readonly claim: string;
  readonly themes: CorrectionTheme[];
}

// A claim for each recurring theme no claim of the judge checks yet; themes that
// would read as the same claim share it.
export const missingClaimsOf = (
  themes: readonly CorrectionTheme[],
  claims: readonly string[],
): readonly MissingClaim[] => {
  const missing: MissingClaim[] = [];

  for (const theme of themes.filter(isRecurring)) {
    if (claims.some((each) => claimCovers(each, theme.summary))) {
      continue;
    }

    const claim = claimOfTheme(theme.summary);
    const same = missing.find((each) => claimCovers(each.claim, claim));

    if (same) {
      same.themes.push(theme);
    } else {
      missing.push({ claim, themes: [theme] });
    }
  }

  return missing;
};

// The claims that check a recurring theme but need not hold yet: what people send work back for is a deal-breaker, so each should hold.
export const claimsToHoldOf = (
  themes: readonly CorrectionTheme[],
  claims: readonly string[],
  mustHold: readonly string[],
): readonly MissingClaim[] => {
  const holding: MissingClaim[] = [];

  for (const theme of themes.filter(isRecurring)) {
    const claim = claims.find((each) => claimCovers(each, theme.summary));

    if (claim === undefined || mustHold.includes(claim)) {
      continue;
    }

    const same = holding.find((each) => each.claim === claim);

    if (same) {
      same.themes.push(theme);
    } else {
      holding.push({ claim, themes: [theme] });
    }
  }

  return holding;
};

export type ClaimEnforcement =
  | {
      readonly keep: true;
      readonly theme: CorrectionTheme;
      readonly since: Date;
      // Accepted first runs the claim fails that ran before people started asking for it.
      readonly olderRuns: number;
      readonly runs: number;
    }
  | { readonly keep: false };

/**
 * Whether the team enforces a claim the judge fails accepted work on: people
 * correct work for it on at least two tasks, and kept doing so after the newest
 * accepted first run that fails it. Then the accepted history is older than the
 * standard, and the claim stays.
 */
export const enforcementOf = (
  claim: string,
  themes: readonly CorrectionTheme[],
  failingAcceptedRunsEndedAt: readonly Date[],
): ClaimEnforcement => {
  const newestAccepted = Math.max(
    0,
    ...failingAcceptedRunsEndedAt.map((each) => each.getTime()),
  );
  const enforcing = themes
    .filter(
      (theme) =>
        claimCovers(claim, theme.summary) &&
        tasksOf(theme) >= ENFORCING_TASKS &&
        theme.corrections.some((each) => each.at.getTime() > newestAccepted),
    )
    .sort((one, other) => other.corrections.length - one.corrections.length);
  const theme = firstOf(enforcing);

  if (theme === undefined) {
    return { keep: false };
  }

  const since = new Date(
    Math.min(...theme.corrections.map((each) => each.at.getTime())),
  );

  return {
    keep: true,
    theme,
    since,
    olderRuns: failingAcceptedRunsEndedAt.filter((each) => each < since).length,
    runs: failingAcceptedRunsEndedAt.length,
  };
};
