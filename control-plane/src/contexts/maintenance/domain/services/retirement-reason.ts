import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import { REACH_FACTS } from '@maintenance/domain/services/usage-detectors/ineffective-memory';

const REACH: readonly string[] = Object.values(REACH_FACTS);

export const retirementReasonOf = (pattern: Pattern): string => {
  const { evidence } = pattern;

  if (evidence.source !== 'usage' || pattern.type !== 'memory') {
    throw new InvalidPatternError(
      'proposes retiring a memory only when the runs show it is about one',
    );
  }

  const { finding } = evidence;

  return [
    `${finding.summary}.`,
    ...finding.facts
      .filter((each) => REACH.includes(each.label))
      .map((each) => `${each.label}: ${each.value}.`),
  ].join(' ');
};
