import type { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import type { TaskAction } from '@insights/domain/value-objects/task-action.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export interface SentBackRun {
  readonly runId: RunId;
  // The person may have sent back another run by name.
  readonly mayBeAnother: boolean;
}

export interface SendBackCorrection {
  // The runs it counted for: none when it was lost, and more than one when it was heard again after another run ended.
  readonly from: readonly RunId[];
  readonly to: RunId;
  readonly changed: readonly RunRecord[];
  // It may count for another run rightly, so a person decides.
  readonly unclear: boolean;
}

// How the records of a task's runs at a station change so that a send-back counts for the run it sent back; null when it does already.
export const sendBackCorrectionOf = (
  records: readonly RunRecord[],
  sentBack: TaskAction,
  run: SentBackRun,
): SendBackCorrection | null => {
  const action = PersonAction.of(sentBack.kind, sentBack.at, sentBack.by);
  const to = records.find((each) => each.runId.equals(run.runId));

  if (!to?.hasEnded) {
    return null;
  }

  const others = records.filter((each) => each !== to);
  const from = others.filter((each) => each.wasDecidedBy(action));
  const counted = to.recordAction(action);

  if (from.length === 0 && counted === to) {
    return null;
  }

  // A run keeps only the first action that decided it, so a later one that named it leaves no trace.
  const mayCountUnseen = others.some((each) => each.wasDecidedBefore(action));

  return {
    from: from.map((each) => each.runId),
    to: to.runId,
    changed: [
      ...from.map((each) => each.withdrawAction(action)),
      ...(counted === to ? [] : [counted]),
    ],
    unclear: run.mayBeAnother && (from.length > 0 || mayCountUnseen),
  };
};
