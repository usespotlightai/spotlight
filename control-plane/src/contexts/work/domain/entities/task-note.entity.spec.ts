import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { TaskNote } from '@work/domain/entities/task-note.entity';
import { DeferredMove } from '@work/domain/value-objects/deferred-move.vo';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { byTheLine, NoteMove } from '@work/domain/value-objects/note-move.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-08-31T10:00:00.000Z');

const aNote = (over: Record<string, unknown> = {}) =>
  TaskNote.of({
    position: NotePosition.of(0),
    voice: Voice.station(),
    station: StationName.of('Triage'),
    stationId: StationId.of('station_triage'),
    body: TaskNoteBody.of('Reproduced on restart.'),
    at: NOW,
    kind: 'passed',
    ...over,
  });

const line = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    stationOf({
      id: StationId.of('station_backlog'),
      key: StationKey.of('backlog'),
      name: StationName.of('Backlog'),
      position: 0,
      kind: 'backlog',
    }),
    stationOf({
      id: StationId.of('station_build'),
      key: StationKey.of('build'),
      name: StationName.of('Build'),
      position: 1,
    }),
    stationOf({
      id: StationId.of('station_done'),
      key: StationKey.of('shipped'),
      name: StationName.of('Done'),
      position: 2,
      kind: 'completed',
    }),
  ],
});

describe('TaskNote', () => {
  it('is the same note wherever it is in the trail, however it has changed', () => {
    const note = aNote({ kind: 'asked' });

    expect(note.read(NOW, UserId.of('user_1')).equals(note)).toBe(true);
    expect(note.equals(aNote({ position: NotePosition.of(1) }))).toBe(false);
  });

  it('carries who wrote it, whole', () => {
    const note = aNote({ voice: Voice.person(UserId.of('user_1')) });

    expect(note.voice.isPerson).toBe(true);
    expect(note.voice.author?.value).toBe('user_1');
  });

  it('waits to be acknowledged where it is a message', () => {
    expect(
      aNote({ kind: 'message', voice: Voice.world() }).unacknowledged,
    ).toBe(true);
    expect(aNote({ kind: 'passed' }).unacknowledged).toBe(false);
  });

  it('waits to be acknowledged where a hook reports what happened outside a run (R11-I-20)', () => {
    const reported = aNote({ kind: 'message', form: 'reported' });

    expect(reported.unacknowledged).toBe(true);
    expect(reported.acknowledge(NOW).unacknowledged).toBe(false);
    expect(aNote({ kind: 'message' }).unacknowledged).toBe(false);
  });

  it('reports for a hook only as a message of a station', () => {
    expect(() => aNote({ kind: 'asked', form: 'reported' })).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      aNote({ kind: 'message', form: 'reported', voice: Voice.world() }),
    ).toThrow(InconsistentStateError);
  });

  it('is acknowledged once, and stays so', () => {
    const handed = aNote({ kind: 'message', voice: Voice.world() }).acknowledge(
      NOW,
    );

    expect(handed.unacknowledged).toBe(false);
    expect(handed.acknowledge(new Date()).acknowledgedAt).toEqual(NOW);
  });

  it('is unread only while a person has been asked something', () => {
    expect(aNote({ kind: 'asked' }).unread).toBe(true);
    expect(aNote({ kind: 'asked' }).read(NOW, UserId.of('user_1')).unread).toBe(
      false,
    );
    expect(aNote({ kind: 'passed' }).unread).toBe(false);
  });

  it('carries a failure, approval or connection only in the form that holds it', () => {
    expect(() =>
      aNote({ form: 'words', failure: TaskFailure.fromRun('exited') }),
    ).toThrow(InconsistentStateError);
    expect(
      aNote({ form: 'failure', failure: TaskFailure.fromRun('exited') })
        .failure,
    ).not.toBeNull();
  });

  it('holds the payload its form names', () => {
    expect(() => aNote({ form: 'failure' })).toThrow(InconsistentStateError);
    expect(() => aNote({ form: 'connection' })).toThrow(InconsistentStateError);
    expect(() => aNote({ kind: 'asked', form: 'approval' })).toThrow(
      InconsistentStateError,
    );
  });

  it('records a decision only on an answer', () => {
    expect(() => aNote({ kind: 'asked', form: 'decision' })).toThrow(
      InconsistentStateError,
    );
    expect(aNote({ kind: 'answered', form: 'decision' }).form).toBe('decision');
  });

  it('suggests closing the task only on a question', () => {
    expect(() => aNote({ kind: 'passed', suggestsClosing: true })).toThrow(
      InconsistentStateError,
    );
    expect(
      aNote({ kind: 'asked', suggestsClosing: true }).suggestsClosing,
    ).toBe(true);
    expect(aNote({ kind: 'asked' }).suggestsClosing).toBe(false);
  });

  it('defers a move only on a message', () => {
    expect(() =>
      aNote({
        kind: 'passed',
        deferredMove: DeferredMove.moveTo(StationId.of('station_build')),
      }),
    ).toThrow(InconsistentStateError);
  });

  it('records a move only on the note that passes the task on', () => {
    const move = NoteMove.to(StationId.of('station_build'), byTheLine());

    expect(aNote({ move }).move).toBe(move);
    expect(() => aNote({ kind: 'message', move })).toThrow(
      InconsistentStateError,
    );
  });

  it('tells a run where the task moves when a deferred move waits', () => {
    const deferred = aNote({
      kind: 'message',
      voice: Voice.world(),
      body: TaskNoteBody.of('The checks failed.'),
      deferredMove: DeferredMove.moveTo(StationId.of('station_build')),
    });

    expect(deferred.toldOn(line).value).toBe(
      TaskNoteBody.deferredMove(
        StationName.of('Build'),
        TaskNoteBody.of('The checks failed.'),
      ).value,
    );
  });

  it('tells a run that an open pull request keeps the task there when a closed one waits to move it', () => {
    const deferred = aNote({
      kind: 'message',
      voice: Voice.world(),
      deferredMove: DeferredMove.moveTo(
        StationId.of('station_build'),
        null,
        Happening.of('github.pull_request.closed-unmerged'),
      ),
    });

    expect(deferred.toldOn(line).value).toContain(
      'and the task has no open pull request when the run ends, the task moves to Build.',
    );
  });

  it('tells a run only what came in where no move waits, or its station is gone', () => {
    const gone = aNote({
      kind: 'message',
      voice: Voice.world(),
      deferredMove: DeferredMove.moveTo(StationId.of('station_gone')),
    });

    expect(aNote().toldOn(line).value).toBe('Reproduced on restart.');
    expect(gone.toldOn(line).value).toBe('Reproduced on restart.');
    expect(gone.toldOn(null).value).toBe('Reproduced on restart.');
  });
});

describe('a station’s note with what Spotlight found under it (R11-P3-59)', () => {
  const NOTICE =
    '**Spotlight could not confirm this note’s checks from the run’s commands.**\n- It says the tests pass, but the run ran no test command Spotlight recognises.\nRun them again before relying on the note.';

  it('reads in its own words without the notice its body ends with', () => {
    const note = aNote({
      body: TaskNoteBody.of(`Rebase onto the base branch.\n\n${NOTICE}`),
      notice: NOTICE,
    });

    expect(note.notice).toBe(NOTICE);
    expect(note.ownWords).toBe('Rebase onto the base branch.');
    expect(aNote().ownWords).toBe('Reproduced on restart.');
  });

  it('keeps its own words apart from each notice that is added', () => {
    const note = aNote({
      body: TaskNoteBody.of(`Rebase onto the base branch.\n\n${NOTICE}`),
      notice: NOTICE,
    }).withNotice('**The checks failed again.**');

    expect(note.body.value).toBe(
      `Rebase onto the base branch.\n\n${NOTICE}\n\n**The checks failed again.**`,
    );
    expect(note.ownWords).toBe('Rebase onto the base branch.');
  });

  it('never carries a notice its body does not end with', () => {
    expect(() => aNote({ notice: NOTICE })).toThrow(InconsistentStateError);
  });
});

describe('whether anybody can have written a note', () => {
  const comment = Voice.fromHappening(Happening.of('github.comment'));
  const failure = TaskFailure.fromHook('deploy', 'exited');

  it.each([
    {
      by: 'an integration',
      over: { kind: 'message', voice: comment },
      is: true,
    },
    { by: 'a hook', over: { kind: 'message', form: 'reported' }, is: true },
    {
      by: 'a hook that failed',
      over: { kind: 'asked', form: 'failure', failure },
      is: true,
    },
    { by: 'a station', over: {}, is: false },
    {
      by: 'a person',
      over: { kind: 'message', voice: Voice.person(UserId.of('user_ada')) },
      is: false,
    },
  ])('tells it of $by where nobody noted it', ({ over, is }) => {
    expect(aNote({ ...over, fromOutside: null }).isFromOutside).toBe(is);
  });

  it('keeps what was noted', () => {
    const note = aNote({ kind: 'message', voice: comment, fromOutside: false });

    expect(note.isFromOutside).toBe(false);
    expect(note.read(NOW, null).isFromOutside).toBe(false);
  });
});
