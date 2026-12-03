import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import {
  TaskNote,
  type TaskNoteKind,
} from '@work/domain/entities/task-note.entity';
import { stationRoundOf } from '@work/domain/services/station-round';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const IMPLEMENTATION = StationId.of('station_implementation');

const REVIEW = StationId.of('station_review');

let position = 0;

const noteOf = (input: {
  minute: number;
  body: string;
  kind?: TaskNoteKind;
  voice?: Voice;
  stationId?: StationId;
}): TaskNote =>
  TaskNote.of({
    position: NotePosition.of(position++),
    station: StationName.of('Implementation'),
    stationId: input.stationId ?? IMPLEMENTATION,
    body: TaskNoteBody.of(input.body),
    at: new Date(Date.UTC(2026, 11, 3, 9, input.minute)),
    voice: input.voice ?? Voice.station(RunId.of('run_1')),
    kind: input.kind ?? 'passed',
  });

const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 3, 9, minute));

const FIRST_ROUND = noteOf({ minute: 1, body: 'Added the owner columns.' });

const SENT_BACK = noteOf({
  minute: 2,
  body: 'The pull request conflicts with main. Rebase it.',
  stationId: REVIEW,
  voice: Voice.station(RunId.of('run_review')),
});

const PERSON = noteOf({
  minute: 3,
  body: 'Keep both sides.',
  kind: 'message',
  voice: Voice.person(UserId.of('user_1')),
});

const SECOND_ROUND = noteOf({
  minute: 5,
  body: 'Rebased on main.',
  voice: Voice.station(RunId.of('run_2')),
});

const NOTES = [FIRST_ROUND, SENT_BACK, PERSON, SECOND_ROUND];

describe('stationRoundOf', () => {
  it('is null for the first run of the task at the station', () => {
    expect(stationRoundOf(NOTES, IMPLEMENTATION, at(0), null)).toBeNull();
    expect(stationRoundOf(NOTES, REVIEW, at(2), null)).toBeNull();
  });

  it('counts the runs that handed the task over at the station before, and holds what was said since the last of them', () => {
    const round = stationRoundOf(NOTES, IMPLEMENTATION, at(4), null);

    expect(round?.round).toBe(2);
    expect(round?.asks.map((each) => each.value)).toEqual([
      'The pull request conflicts with main. Rebase it.',
      'Keep both sides.',
    ]);
  });

  it('reads only the notes written before the run was ordered', () => {
    const round = stationRoundOf(NOTES, IMPLEMENTATION, at(6), null);

    expect(round?.round).toBe(3);
    expect(round?.asks).toEqual([]);
  });

  it('keeps a run that asked a person, and the run going on with the answer, in the same round', () => {
    expect(
      stationRoundOf(
        [
          noteOf({ minute: 1, body: 'Which index?', kind: 'asked' }),
          noteOf({
            minute: 2,
            body: 'On lower(owner_email).',
            kind: 'answered',
            voice: Voice.person(UserId.of('user_1')),
          }),
        ],
        IMPLEMENTATION,
        at(4),
        null,
      ),
    ).toBeNull();
  });

  it('does not count a note a person wrote at the station as a round', () => {
    expect(
      stationRoundOf(
        [
          noteOf({
            minute: 1,
            body: 'Mind the migration.',
            kind: 'message',
            voice: Voice.person(UserId.of('user_1')),
          }),
        ],
        IMPLEMENTATION,
        at(4),
        null,
      ),
    ).toBeNull();
  });
});
