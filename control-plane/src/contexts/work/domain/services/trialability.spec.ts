import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import {
  TaskNote,
  type TaskNoteKind,
} from '@work/domain/entities/task-note.entity';
import {
  wentOnAfterAskingIn,
  trialBlockOf,
  wentOnAfterAsking,
} from '@work/domain/services/trialability';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const RUN = RunId.of('run_1');
const OTHER = RunId.of('run_2');
const AT = new Date('2026-12-07T00:00:00.000Z');

const noteOf = (position: number, kind: TaskNoteKind, voice: Voice): TaskNote =>
  TaskNote.of({
    position: NotePosition.of(position),
    station: StationName.of('Review'),
    stationId: StationId.of('station_1'),
    body: TaskNoteBody.of('A note.'),
    at: AT,
    voice,
    kind,
  });

describe('wentOnAfterAsking', () => {
  it('finds a run that wrote again after its ask', () => {
    expect(wentOnAfterAsking(['asked', 'passed'])).toBe(true);
    expect(wentOnAfterAsking(['message', 'asked', 'asked'])).toBe(true);
  });

  it('keeps a run whose ask was its last note, or that never asked', () => {
    expect(wentOnAfterAsking(['asked'])).toBe(false);
    expect(wentOnAfterAsking(['message', 'asked'])).toBe(false);
    expect(wentOnAfterAsking(['passed'])).toBe(false);
    expect(wentOnAfterAsking([])).toBe(false);
  });
});

describe('wentOnAfterAskingIn', () => {
  it('reads only the notes of the run, in order', () => {
    const handedToAPerson = [
      noteOf(0, 'asked', Voice.station(RUN)),
      noteOf(1, 'passed', Voice.station(null)),
      noteOf(2, 'passed', Voice.station(OTHER)),
    ];

    expect(wentOnAfterAskingIn(handedToAPerson, RUN)).toBe(false);
    expect(
      wentOnAfterAskingIn(
        [...handedToAPerson, noteOf(3, 'passed', Voice.station(RUN))],
        RUN,
      ),
    ).toBe(true);
  });
});

describe('trialBlockOf', () => {
  it('refuses a run that went on with a person’s answer', () => {
    expect(
      trialBlockOf({
        inWorkspace: true,
        taskId: TaskId.of('task_1'),
        stationId: StationId.of('station_1'),
        ended: true,
        startedFrom: true,
        archive: 'none',
        briefed: true,
        taskExists: true,
        wentOnAfterAsking: true,
      })?.reason,
    ).toBe('asked-a-person');
  });
});
