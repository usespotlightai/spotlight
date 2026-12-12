import { verdictWaitEnd } from '@insights/domain/services/measured-runs';
import type { RunFact } from '@insights/domain/value-objects/run-fact.vo';

export interface SettledRunOutcome {
  readonly settled: boolean;
  // Whether its station failed it, by the station-success rule; null for a run with no verdict, such as one that failed, as measured runs leave it out.
  readonly sentBackOrHeld: boolean | null;
  readonly checkFailed: boolean;
}

export const settledRunOf = (fact: RunFact, now: Date): SettledRunOutcome => {
  const verdict = fact.stationVerdict;

  return {
    settled: fact.failed || verdictWaitEnd(fact, now) === null,
    sentBackOrHeld: verdict === null ? null : !verdict,
    checkFailed: fact.checks === 'failed',
  };
};
