import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  TaskNote,
  type TaskNoteKind,
} from '@work/domain/entities/task-note.entity';
import { handedOverBy } from '@work/domain/services/handed-over-by';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import { BY_A_RUN, NoteMove } from '@work/domain/value-objects/note-move.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

let ids = 0;

const LINE = deliveryLineOf({
  workspaceId: WorkspaceId.of('workspace_1'),
  teamId: TeamId.of('team_1'),
  newId: () => `station_${++ids}`,
});

const idOf = (key: string): StationId => {
  const station = LINE.stationKeyed(StationKey.of(key));

  if (!station) {
    throw new Error(`the Delivery line has no station ${key}`);
  }

  return station.id;
};

const TRIAGE = idOf('triage');

const SPEC = idOf('spec');

const REMOVED = StationId.of('station_removed');

const RUN = RunId.of('run_1');

const noteOf = (input: {
  at: number;
  body: string;
  kind: TaskNoteKind;
  voice?: Voice;
  stationId?: StationId;
  station?: string;
  movedTo?: StationId;
}): TaskNote =>
  TaskNote.of({
    position: NotePosition.of(input.at),
    station: StationName.of(input.station ?? 'Triage'),
    stationId: input.stationId ?? TRIAGE,
    body: TaskNoteBody.of(input.body),
    at: new Date('2026-11-30T03:05:45.000Z'),
    voice: input.voice ?? Voice.station(RUN),
    kind: input.kind,
    move: input.movedTo ? NoteMove.to(input.movedTo, BY_A_RUN) : null,
  });

const passedTo = (to: StationId, at = 0): TaskNote =>
  noteOf({ at, body: 'Clear to plan: yes.', kind: 'passed', movedTo: to });

const laterAt = (stationId: StationId, station: string): TaskNote =>
  noteOf({
    at: 1,
    body: 'The plan.',
    kind: 'passed',
    voice: Voice.station(RunId.of('run_2')),
    stationId,
    station,
  });

describe('handedOverBy', () => {
  it('is the note the run passed the task on with, and the station the line names for where it went', () => {
    const handover = handedOverBy([passedTo(SPEC)], RUN, LINE);

    expect(handover?.note.value).toBe('Clear to plan: yes.');
    expect(handover?.to).toEqual({
      kind: 'station',
      name: StationName.of('Spec'),
    });
  });

  it('takes the name from the line over the name a later note was written under', () => {
    expect(
      handedOverBy([passedTo(SPEC), laterAt(SPEC, 'Planning')], RUN, LINE)?.to,
    ).toEqual({ kind: 'station', name: StationName.of('Spec') });
  });

  it('hands the task on to the end of its line where it went to the completed station', () => {
    expect(handedOverBy([passedTo(idOf('completed'))], RUN, LINE)?.to).toEqual({
      kind: 'onward',
    });
  });

  it('names a station the line no longer has by a later note written there, and leaves it unnamed where none was', () => {
    expect(
      handedOverBy([passedTo(REMOVED), laterAt(REMOVED, 'Design')], RUN, LINE)
        ?.to,
    ).toEqual({ kind: 'station', name: StationName.of('Design') });
    expect(handedOverBy([passedTo(REMOVED)], RUN, LINE)?.to).toEqual({
      kind: 'station',
      name: null,
    });
    expect(handedOverBy([passedTo(SPEC)], RUN, null)?.to).toEqual({
      kind: 'station',
      name: null,
    });
  });

  it('hands the task to a person where the run asked one', () => {
    expect(
      handedOverBy(
        [noteOf({ at: 0, body: 'Clear to plan: no.', kind: 'asked' })],
        RUN,
        LINE,
      )?.to,
    ).toEqual({ kind: 'person' });
  });

  it('hands it on to the end of its line where the run finished the task', () => {
    expect(
      handedOverBy(
        [noteOf({ at: 0, body: 'Done.', kind: 'passed' })],
        RUN,
        LINE,
      )?.to,
    ).toEqual({ kind: 'onward' });
  });

  it('is the last handover of the run, and none for a run that only spoke', () => {
    const notes = [
      noteOf({ at: 0, body: 'Clear to plan: no.', kind: 'asked' }),
      passedTo(SPEC, 1),
      laterAt(SPEC, 'Spec'),
    ];

    expect(handedOverBy(notes, RUN, LINE)?.note.value).toBe(
      'Clear to plan: yes.',
    );
    expect(
      handedOverBy(
        [noteOf({ at: 0, body: 'Looking.', kind: 'message' })],
        RUN,
        LINE,
      ),
    ).toBeNull();
    expect(handedOverBy(notes, RunId.of('run_3'), LINE)).toBeNull();
  });
});
