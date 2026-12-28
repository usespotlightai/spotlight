import type { InboxNote } from '@work/application/ports/inbox-reader.port';
import {
  failureIn,
  movedIn,
} from '@work/infrastructure/persistence/drizzle/readers/task-trail';
import { describe, expect, it } from 'vitest';

const note = (
  position: number,
  failure: InboxNote['failure'],
  kind: InboxNote['kind'] = 'asked',
): InboxNote => ({
  position,
  kind,
  form: failure ? 'failure' : 'words',
  voice: 'station',
  station: 'Implementation',
  stationId: 'station_implementation',
  stationColor: '#edc12b',
  stationPosition: 1,
  runId: 'run_1',
  body: '',
  attachments: [],
  at: new Date('2026-09-26T09:15:00.000Z'),
  author: null,
  coAuthors: [],
  agent: null,
  tagged: [],
  source: null,
  deferredTo: null,
  readAt: null,
  approval: null,
  failure,
  connection: null,
  resumption: null,
  move: null,
  suggestsClosing: false,
});

describe('failureIn', () => {
  it('is the failure the conversation is about, with how often it happened', () => {
    const exited = { source: 'run', code: 'exited', occurrences: 3 };

    expect(failureIn([note(0, null), note(1, exited)])).toEqual(exited);
  });

  it('is the latest failure where the conversation reported more than one', () => {
    const looped = {
      source: 'hook:notify-slack',
      code: 'loop',
      occurrences: 1,
    };

    expect(
      failureIn([
        note(0, { source: 'run', code: 'exited', occurrences: 2 }),
        note(1, looped),
        note(2, null, 'message'),
        note(3, null, 'answered'),
      ]),
    ).toEqual(looped);
  });

  it('is a failure that is told while a question waits', () => {
    const looped = { source: 'hook:notify', code: 'loop', occurrences: 1 };

    expect(failureIn([note(0, null), note(1, looped, 'message')])).toEqual(
      looped,
    );
  });

  it('is nothing once a later question asks for something else', () => {
    const exited = { source: 'run', code: 'exited', occurrences: 1 };

    expect(
      failureIn([
        note(0, exited),
        note(1, null, 'answered'),
        note(2, null),
        note(3, null, 'message'),
      ]),
    ).toBeNull();
    expect(
      failureIn([note(0, exited), note(1, null), note(2, exited)]),
    ).toEqual(exited);
  });

  it('is nothing where the conversation is not about a failure', () => {
    expect(failureIn([note(0, null), note(1, null)])).toBeNull();
  });
});

describe('movedIn', () => {
  const named = new Map([['user_leon', { name: 'Leon', image: null }]]);

  it('names the person who moved the task, where a person did', () => {
    expect(
      movedIn(
        { to: 'station_backlog', by: 'person', who: 'user_leon', why: null },
        'Backlog',
        named,
      ),
    ).toEqual({
      station: 'Backlog',
      by: 'person',
      person: { id: 'user_leon', name: 'Leon', image: null },
      why: null,
    });
  });

  it('names someone, with the reason given, where the person is no longer known', () => {
    expect(
      movedIn(
        {
          to: 'station_backlog',
          by: 'person',
          who: 'user_gone',
          why: 'Wrong image.',
        },
        'Backlog',
        named,
      ),
    ).toEqual({
      station: 'Backlog',
      by: 'person',
      person: { id: 'user_gone', name: 'Someone', image: null },
      why: 'Wrong image.',
    });
  });

  it('names no person where the line moved the task', () => {
    expect(
      movedIn(
        { to: 'station_done', by: 'line', who: null, why: 'Merged.' },
        'Completed',
        named,
      ),
    ).toEqual({
      station: 'Completed',
      by: 'line',
      person: null,
      why: 'Merged.',
    });
  });

  it('is nothing where the note records no move', () => {
    expect(movedIn(null, null, named)).toBeNull();
  });
});
