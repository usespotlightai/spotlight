import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';

/**
 * A run's place among the runs that passed its task on from a station: the task came back for round 2 and on, with
 * what was said on it since that station last passed it on, such as a review to answer or a conflict to resolve.
 */
export interface StationRound {
  readonly round: number;
  readonly asks: readonly TaskNoteBody[];
}

// A run that asked a person goes on with the answer in the same round.
const passedOnAt = (note: TaskNote, stationId: StationId): RunId | null =>
  note.voice.isStation &&
  note.stationId.equals(stationId) &&
  note.kind === 'passed'
    ? note.voice.run
    : null;

/** The round of a run ordered at the station at `orderedAt`; null for its first. */
export const stationRoundOf = (
  notes: readonly TaskNote[],
  stationId: StationId,
  orderedAt: Date,
  line: LineMap | null,
): StationRound | null => {
  const before = notes.filter((each) => each.at < orderedAt);
  const runs = new Set<string>();
  let last = -1;

  before.forEach((note, at) => {
    const run = passedOnAt(note, stationId);

    if (run) {
      runs.add(run.value);
      last = at;
    }
  });

  return runs.size === 0
    ? null
    : {
        round: runs.size + 1,
        asks: before.slice(last + 1).map((each) => each.toldOn(line)),
      };
};
