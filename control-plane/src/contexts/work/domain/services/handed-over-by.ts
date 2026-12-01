import { itemAt } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import type { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';

/** Where a run handed its task: to a person, to a station of the line, or on to its end. */
type HandedTo =
  | { readonly kind: 'person' }
  | { readonly kind: 'station'; readonly name: StationName }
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

const toOf = (handover: TaskNote, later: readonly TaskNote[]): HandedTo => {
  if (handover.kind === 'asked') {
    return { kind: 'person' };
  }

  const to = handover.move?.to;
  const name = to
    ? later.find((each) => each.stationId.equals(to))?.station
    : null;

  return name ? { kind: 'station', name } : { kind: 'onward' };
};

/** The last handover the run made on its task, or null where it made none. */
export const handedOverBy = (
  notes: readonly TaskNote[],
  run: RunId,
): RunHandover | null => {
  const at = notes.reduce(
    (last, each, index) => (handsOver(each, run) ? index : last),
    -1,
  );
  const note = itemAt(notes, at);

  return note ? { note: note.body, to: toOf(note, notes.slice(at + 1)) } : null;
};
