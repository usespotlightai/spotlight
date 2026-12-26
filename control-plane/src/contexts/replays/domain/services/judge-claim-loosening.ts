import { isWordedClaim } from '@replays/domain/services/judge-claim-tightening';
import { MAX_CLAIM_LENGTH } from '@shared-kernel/domain/value-objects/judge-criteria.vo';

// The judge answers that a claim does not apply where the task's asks do not call for its work, so this scope lets it pass work people accepted without it.
const SCOPE = 'where the task asks for it';

// The main verbs of a claim that asks for extra work, such as a test, a doc or a note. Only such work can be absent where the task does not call for it.
const EXTRA_WORK = new Set(
  [
    'add',
    'update',
    'document',
    'say',
    'note',
    'name',
    'include',
    'link',
    'explain',
    'describe',
    'list',
    'mention',
  ].flatMap((verb) => [verb, verb.endsWith('s') ? `${verb}es` : `${verb}s`]),
);

// Words that start a claim before its subject.
const DETERMINERS = new Set(['the', 'a', 'an', 'each', 'every', 'its', 'this']);

// Words a claim's main verb can be, apart from the verbs of extra work: a third-person verb, or a verb that is not one.
const OTHER_VERBS = new Set([
  'is',
  'are',
  'was',
  'were',
  'be',
  'must',
  'should',
  'can',
  'will',
  'do',
  'did',
  'keep',
  'stay',
  'pass',
  'build',
  'hold',
]);

// The words to look in for the main verb, after a determiner and the subject's first word: "The note says …", "The PR description names …".
const VERB_WITHIN = 3;

// A claim that forbids something: the scope would turn it around, so that "does not commit secrets" holds only where the task asks for it.
const NEGATIVE =
  /\b(?:not|never|no|none|nothing|avoids?|avoiding|refrains?)\b|n['’]t\b/i;

// A claim that restricts the work or states a rule, such as "Updates only files under src/.", "Writes logs without secrets." or "Always updates the lockfile.": it protects something, so it holds whatever the task asks.
const RESTRICTING =
  /\b(?:only|solely|exclusively|without|except|unless|outside|instead|required|mandatory|must|always|every)\b/i;

// A claim that already holds only where the work is asked for, such as "… when asked." or "…, if at all.".
const CONDITIONAL =
  /\b(?:if|when|where)\b[^.]*\b(?:ask(?:s|ed)?|request(?:s|ed)?|need(?:s|ed)?)\b|\bif at all\b/i;

// A plural noun at the start, as in "Commit messages include …", reads as the verb; that errs only toward leaving the claim as it is.
const isVerbLike = (word: string): boolean =>
  EXTRA_WORK.has(word) || OTHER_VERBS.has(word) || word.endsWith('s');

// The claim's main verb: the first word that reads as a verb, after a determiner and its subject; null where none does.
const mainVerbOf = (text: string): string | null => {
  const words = text
    .toLowerCase()
    .split(/\s+/)
    .map((each) => each.replace(/[^a-z']/g, ''));
  const from = DETERMINERS.has(words[0] ?? '') ? 2 : 0;

  return (
    words.slice(from, from + VERB_WITHIN).find((each) => isVerbLike(each)) ??
    null
  );
};

/**
 * A claim the judge fails on work people accepted, limited to hold only where
 * the task asks for its work (R11-P2-97). Only a claim whose main verb asks for
 * extra work, such as "Adds a test …" or "The note says …", is limited. Null
 * for any other claim, for one that forbids or restricts something, for one
 * that already holds only where the work is asked for, for one that Spotlight
 * reads by its exact words, and where the rewrite would be longer than a claim
 * may be.
 */
export const loosenedClaimOf = (claim: string): string | null => {
  const text = claim.trim().replace(/(?<![.\s])[.\s]+$/, '');
  const verb = mainVerbOf(text);

  if (
    text.length === 0 ||
    text.includes(SCOPE) ||
    CONDITIONAL.test(text) ||
    isWordedClaim(claim) ||
    verb === null ||
    !EXTRA_WORK.has(verb) ||
    NEGATIVE.test(text) ||
    RESTRICTING.test(text)
  ) {
    return null;
  }

  const rewrite = `${text}, ${SCOPE}.`;

  return rewrite.length <= MAX_CLAIM_LENGTH ? rewrite : null;
};
