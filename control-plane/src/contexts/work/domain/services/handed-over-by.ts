import { itemAt } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';

/**
 * Where a run handed its task: to a person, to a station of the line, or on to its end. The station has no name where
 * neither the line nor a later note can name it, as when the station was removed before any note was written there.
 */
type HandedTo =
  | { readonly kind: 'person' }
  | { readonly kind: 'station'; readonly name: StationName | null }
  | { readonly kind: 'onward' };

/** What a run of a task handed over: the note it left, and where it handed the task with it. */
export interface RunHandover {
  readonly note: TaskNoteBody;
  readonly to: HandedTo;
}

const handsOver = (note: TaskNote, run: RunId): boolean =>
  note.voice.isStation &&
  (note.voice.run?.equals(run) ?? false) &&
  (note.kind === 'passed' || note.kind === 'asked');

/** The station the line names, or else the name a later note was written under there. */
const stationTo = (
  to: StationId,
  line: LineMap | null,
  later: readonly TaskNote[],
): HandedTo => {
  const station = line?.stationAt(to);

  if (station) {
    return station.isCompleted
      ? { kind: 'onward' }
      : { kind: 'station', name: station.name };
  }

  const noted = later.find((each) => each.stationId.equals(to))?.station;

  return { kind: 'station', name: noted ?? null };
};

const toOf = (
  handover: TaskNote,
  line: LineMap | null,
  later: readonly TaskNote[],
): HandedTo => {
  if (handover.kind === 'asked') {
    return { kind: 'person' };
  }

  const to = handover.move?.to;

  return to ? stationTo(to, line, later) : { kind: 'onward' };
};

/**
 * The last handover the run made on its task, or null where it made none. The line the run worked on names the station
 * it went to; a later note names it only where that line no longer has the station.
 */
export const handedOverBy = (
  notes: readonly TaskNote[],
  run: RunId,
  line: LineMap | null,
): RunHandover | null => {
  const at = notes.reduce(
    (last, each, index) => (handsOver(each, run) ? index : last),
    -1,
  );
  const note = itemAt(notes, at);

  return note
    ? { note: note.body, to: toOf(note, line, notes.slice(at + 1)) }
    : null;
};
