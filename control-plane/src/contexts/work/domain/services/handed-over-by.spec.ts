import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import {
  TaskNote,
  type TaskNoteKind,
} from '@work/domain/entities/task-note.entity';
import { handedOverBy } from '@work/domain/services/handed-over-by';
import { BY_A_RUN, NoteMove } from '@work/domain/value-objects/note-move.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const TRIAGE = StationId.of('station_triage');

const SPEC = StationId.of('station_spec');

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

const atSpec = noteOf({
  at: 1,
  body: 'The plan.',
  kind: 'passed',
  voice: Voice.station(RunId.of('run_2')),
  stationId: SPEC,
  station: 'Spec',
});

describe('handedOverBy', () => {
  it('is the note the run passed the task on with, and the station it passed it to', () => {
    const handover = handedOverBy(
      [
        noteOf({
          at: 0,
          body: 'Clear to plan: yes.',
          kind: 'passed',
          movedTo: SPEC,
        }),
        atSpec,
      ],
      RUN,
    );

    expect(handover?.note.value).toBe('Clear to plan: yes.');
    expect(handover?.to).toEqual({
      kind: 'station',
      name: StationName.of('Spec'),
    });
  });

  it('hands the task to a person where the run asked one', () => {
    expect(
      handedOverBy(
        [noteOf({ at: 0, body: 'Clear to plan: no.', kind: 'asked' })],
        RUN,
      )?.to,
    ).toEqual({ kind: 'person' });
  });

  it('hands it on to the end of its line where no station holds it after', () => {
    expect(
      handedOverBy([noteOf({ at: 0, body: 'Done.', kind: 'passed' })], RUN)?.to,
    ).toEqual({ kind: 'onward' });
  });

  it('is the last handover of the run, and none for a run that only spoke', () => {
    const notes = [
      noteOf({ at: 0, body: 'Clear to plan: no.', kind: 'asked' }),
      noteOf({
        at: 1,
        body: 'Clear to plan: yes.',
        kind: 'passed',
        movedTo: SPEC,
      }),
      atSpec,
    ];

    expect(handedOverBy(notes, RUN)?.note.value).toBe('Clear to plan: yes.');
    expect(
      handedOverBy([noteOf({ at: 0, body: 'Looking.', kind: 'message' })], RUN),
    ).toBeNull();
    expect(handedOverBy(notes, RunId.of('run_3'))).toBeNull();
  });
});
