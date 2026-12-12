import { verdictWaitEnd } from '@insights/domain/services/measured-runs';
import type { RunFact } from '@insights/domain/value-objects/run-fact.vo';

export interface SettledRunOutcome {
  readonly settled: boolean;
  readonly sentBackOrHeld: boolean;
  readonly checkFailed: boolean;
}

export const settledRunOf = (fact: RunFact, now: Date): SettledRunOutcome => {
  const label = fact.humanLabel;

  return {
    settled: fact.failed || verdictWaitEnd(fact, now) === null,
    sentBackOrHeld: fact.failed || (label !== null && !label.passes),
    checkFailed: fact.checks === 'failed',
  };
};
