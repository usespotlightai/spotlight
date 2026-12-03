import { normalizedClaim } from '@replays/domain/services/effect-claims';
import type { AcceptedChange } from '@replays/domain/services/judge-evidence';
import { itemAt } from '@shared-kernel/domain/item-at';
import {
  ADDS_TESTS_CLAIM,
  ADDS_TESTS_CLAIM_BEFORE,
} from '@shared-kernel/domain/value-objects/judge-criteria.vo';

/** What the accepted change touches: no file, only docs, only tests (and docs), or code. */
export type ChangeShape = 'no-change' | 'docs-only' | 'tests-only' | 'code';

const ADDS_TESTS_CLAIMS: ReadonlySet<string> = new Set([
  normalizedClaim(ADDS_TESTS_CLAIM),
  normalizedClaim(ADDS_TESTS_CLAIM_BEFORE),
]);

const DOC_FILE = /\.(md|mdx|markdown|rst|adoc)$/i;

const DOC_NAME =
  /^(readme|changelog|license|contributing|notice)(\.(md|txt|rst))?$/i;

const TEST_FILE =
  /([._-](test|spec)s?\.[^./]+$)|(^test_[^/]*\.py$)|(Tests?\.(java|kt|cs|swift)$)/;

const TEST_DIRECTORY = /^(tests?|__tests__|e2e)$/i;

const partsOf = (path: string) => {
  const segments = path.split('/');

  return {
    name: itemAt(segments, segments.length - 1) ?? '',
    directories: segments.slice(0, -1),
  };
};

const isDoc = (path: string): boolean => {
  const { name } = partsOf(path);

  return DOC_FILE.test(name) || DOC_NAME.test(name);
};

const isTest = (path: string): boolean => {
  const { name, directories } = partsOf(path);

  return (
    TEST_FILE.test(name) ||
    directories.some((each) => TEST_DIRECTORY.test(each))
  );
};

export const changeShapeOf = (paths: readonly string[]): ChangeShape => {
  const code = paths.filter((each) => !isDoc(each));

  if (paths.length === 0) {
    return 'no-change';
  }
  if (code.length === 0) {
    return 'docs-only';
  }

  return code.every(isTest) ? 'tests-only' : 'code';
};

const shapeOfAccepted = (accepted: AcceptedChange): ChangeShape =>
  accepted.source === 'accepted-handover'
    ? 'no-change'
    : changeShapeOf(accepted.hunks.map((each) => each.path));

const WHY: Readonly<Record<Exclude<ChangeShape, 'code'>, string>> = {
  'no-change':
    'Does not apply: the change people accepted for this task changed no file, so it has no behaviour for tests to check.',
  'docs-only':
    'Does not apply: the change people accepted for this task changes only docs, so it has no behaviour for tests to check.',
  'tests-only':
    'Does not apply: the change people accepted for this task changes only tests, so there is no change of behaviour they could fail without.',
};

export interface InapplicableClaim {
  readonly index: number;
  readonly reason: string;
}

/**
 * The claims the diff settles as not applying, never by the judge. They are decided from the change people accepted,
 * not the candidate's, so a candidate cannot make a claim inapplicable by what it leaves out. Where the accepted
 * change is only tests, they are the work itself: the reference question asks for them, and they have no change
 * of their own to fail without.
 */
export const inapplicableClaimsOf = (
  claims: readonly string[],
  accepted: AcceptedChange,
): readonly InapplicableClaim[] => {
  const shape = shapeOfAccepted(accepted);

  if (shape === 'code') {
    return [];
  }

  return claims.flatMap((claim, index) =>
    ADDS_TESTS_CLAIMS.has(normalizedClaim(claim))
      ? [{ index, reason: WHY[shape] }]
      : [],
  );
};

const MAX_JUDGE_FOUND = 1;

/**
 * The claims, by index into those asked, that the judge found do not apply and that count so. Only a later round's
 * asks can take a claim out, and a judge that takes out more than one is trusted with none.
 */
export const judgeFoundInapplicable = (
  found: readonly number[],
  laterRound: boolean,
): readonly number[] =>
  laterRound && found.length <= MAX_JUDGE_FOUND ? found : [];
