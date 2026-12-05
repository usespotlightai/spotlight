import {
  type StationPass,
  sendsBack,
} from '@maintenance/domain/services/agent-review';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import type { RunTrigger } from '@maintenance/domain/value-objects/run-trigger';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

interface StationRun {
  readonly stationId: StationId;
  readonly orderedAt: Date;
}

// A person sending work back corrects what the station they send it to made: its last run before they did. Null when that station never ran.
export const sentBackRunOf = <Run extends StationRun>(
  runs: readonly Run[],
  sentBack: { readonly to: StationId; readonly at: Date },
): Run | null =>
  runs
    .filter(
      (each) =>
        each.stationId.equals(sentBack.to) &&
        each.orderedAt.getTime() < sentBack.at.getTime(),
    )
    .reduce<Run | null>(
      (last, each) =>
        last && last.orderedAt.getTime() > each.orderedAt.getTime()
          ? last
          : each,
      null,
    );

// The note of a person's words that a station's run passed on back up the line: the station sends their correction back to whoever made the work.
export const passedBackWordsOf = (
  stations: readonly StationId[],
  pass: StationPass,
  trigger: RunTrigger,
): number | null =>
  trigger.kind === 'said' && sendsBack(stations, pass)
    ? trigger.notePosition
    : null;

// What a person says that a station can pass on: a message or a send-back by message, not a hold.
export const passesOn = (source: CorrectionSource): boolean =>
  source === 'sent-back' || source === 'message';
