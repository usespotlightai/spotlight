import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { OutsideCause } from '@maintenance/domain/services/outside-cause';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';

// The corrections that bring a run's work back to its station: a person's send-back, hold or review, or an agent's review.
const SENDS_BACK: ReadonlySet<CorrectionSource> = new Set([
  'sent-back',
  'held',
  'review-comment',
  'agent-review',
]);

// The causes that make a send-back no failure of the run: the base moved under it, the team took it back, or the run stopped outside its station.
const EXCUSES: ReadonlySet<OutsideCause> = new Set([
  'base-moved',
  'retracted',
  'infrastructure-stop',
]);

export type SendBackCause = 'base-moved' | 'retracted' | 'infrastructure-stop';

const excusing = (cause: OutsideCause | null): cause is SendBackCause =>
  cause !== null && EXCUSES.has(cause);

// The outside cause of the send-back that brought each run's work back (R11-P3-34). Only a run whose every send-back correction has one is excused: one finding of its own makes the send-back the run's.
export const sendBackCausesOf = (
  corrections: readonly Correction[],
): ReadonlyMap<string, SendBackCause> => {
  const byRun = new Map<string, Correction[]>();

  for (const each of corrections) {
    if (SENDS_BACK.has(each.source)) {
      byRun.set(each.runId.value, [
        ...(byRun.get(each.runId.value) ?? []),
        each,
      ]);
    }
  }

  return new Map(
    [...byRun].flatMap(([runId, sendBacks]): [string, SendBackCause][] => {
      const causes = sendBacks.map((each) => each.outside).filter(excusing);
      // Every run here has a send-back, so a run whose every one is excused has a cause.
      const [first] = causes;

      return causes.length === sendBacks.length
        ? [[runId, causes.includes('base-moved') ? 'base-moved' : first]]
        : [];
    }),
  );
};

// When a correction first faulted each run's own work, for the runs one does, by the correction rule (faultsItsRun): Insights fails such a run at its station.
export const faultedAtOf = (
  corrections: readonly Correction[],
): ReadonlyMap<string, Date> => {
  const faulted = new Map<string, Date>();

  for (const each of corrections) {
    const first = faulted.get(each.runId.value);

    if (each.faultsItsRun && (!first || each.at.getTime() < first.getTime())) {
      faulted.set(each.runId.value, each.at);
    }
  }

  return faulted;
};
