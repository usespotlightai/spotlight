import { describe, expect, it } from 'vitest';

import {
  followedOnAfter,
  lastSeenIn,
  lastNoteOf,
  type RunNotes,
  withMessagesInFlight,
} from '@/lib/run-notes';
import { partial } from '@/test/partial';

type Note = RunNotes['notes'][number];

describe('lastNoteOf', () => {
  it('finds the last note of a run, so its thread opens there', () => {
    const notes = [
      { position: 0, runId: 'run_1' },
      { position: 1, runId: null },
      { position: 2, runId: 'run_2' },
      { position: 3, runId: 'run_2' },
    ];

    expect(lastNoteOf(notes, 'run_2')).toBe(3);
    expect(lastNoteOf(notes, 'run_9')).toBeNull();
  });
});

describe('lastSeenIn', () => {
  it('counts the notes that the page folds', () => {
    expect(lastSeenIn({ notes: [], folded: [] })).toBe(-1);
    expect(lastSeenIn({ notes: [{ position: 2 }], folded: [{ to: 6 }] })).toBe(
      6,
    );
  });
});

describe('withMessagesInFlight', () => {
  const thread = partial<RunNotes>({
    runId: 'run_1',
    station: partial<RunNotes['station']>({
      name: 'Implementation',
      color: '#5c66d9',
      position: 2,
    }),
    progress: null,
    notes: [
      partial<Note>({ position: 4, runId: 'run_1', body: 'The tests failed.' }),
    ],
  });

  const sam = { id: 'user_1', name: 'Sam', image: null };

  const outgoing = (over: Record<string, unknown> = {}) => ({
    teamId: 'team_1',
    runId: 'run_1',
    body: 'try again',
    attachments: [],
    files: [],
    sentAt: Date.parse('2026-10-20T10:00:00.000Z'),
    ...over,
  });

  it('keeps the thread as it is without a message on its way', () => {
    expect(withMessagesInFlight(thread, [], sam)).toBe(thread);
  });

  it('adds the messages on their way after the last note, from the person', () => {
    expect(
      withMessagesInFlight(thread, [outgoing()], sam).notes.at(-1),
    ).toMatchObject({
      position: 5,
      kind: 'message',
      voice: 'person',
      station: 'Implementation',
      body: 'try again',
      at: '2026-10-20T10:00:00.000Z',
      author: sam,
    });
  });

  it('shows the files of a message on its way', () => {
    const file = {
      id: 'att_1',
      name: 'log.txt',
      contentType: 'text/plain',
      size: 12,
    };

    expect(
      withMessagesInFlight(thread, [outgoing({ files: [file] })], sam).notes.at(
        -1,
      ),
    ).toMatchObject({ attachments: [file] });
  });

  it('leaves out a message once the thread has it from the server', () => {
    const arrived = partial<RunNotes>({
      ...thread,
      notes: [
        ...thread.notes,
        partial<Note>({
          position: 5,
          voice: 'person',
          body: 'try again',
          author: sam,
          attachments: [],
          at: '2026-10-20T10:00:01.000Z',
        }),
      ],
    });

    expect(withMessagesInFlight(arrived, [outgoing()], sam)).toBe(arrived);
  });

  it('matches each message from the server to one message on its way', () => {
    const once = partial<RunNotes>({
      ...thread,
      notes: [
        ...thread.notes,
        partial<Note>({
          position: 5,
          voice: 'person',
          body: 'ok',
          author: sam,
          attachments: [],
          at: '2026-10-20T10:00:01.000Z',
        }),
      ],
    });

    expect(
      withMessagesInFlight(
        once,
        [outgoing({ body: 'ok ' }), outgoing({ body: 'ok' })],
        sam,
      ).notes.map((each) => each.body),
    ).toEqual(['The tests failed.', 'ok', 'ok']);
  });

  it('still shows a message with the words of one that the person already saw', () => {
    const once = partial<RunNotes>({
      ...thread,
      notes: [
        partial<Note>({
          position: 5,
          voice: 'person',
          body: 'ok',
          author: sam,
          attachments: [],
          at: '2026-10-20T10:00:01.000Z',
        }),
      ],
    });
    const again = outgoing({ body: 'ok', after: 5 });

    expect(withMessagesInFlight(once, [again], sam).notes).toHaveLength(2);
  });

  it('drops a message without words once the server has its files', () => {
    const file = {
      id: 'att_1',
      name: 'log.txt',
      contentType: 'text/plain',
      size: 12,
    };
    const arrived = partial<RunNotes>({
      ...thread,
      notes: [
        partial<Note>({
          position: 5,
          voice: 'person',
          body: 'Attached log.txt.',
          author: sam,
          attachments: [file],
          at: '2026-10-20T10:00:01.000Z',
        }),
      ],
    });
    const files = outgoing({ body: '', attachments: ['att_1'], after: 4 });

    expect(withMessagesInFlight(arrived, [files], sam)).toBe(arrived);
  });

  it('drops a message of files only once the server has it with the same files', () => {
    const file = {
      id: 'att_1',
      name: 'log.txt',
      contentType: 'text/plain',
      size: 12,
    };
    const arrived = partial<RunNotes>({
      ...thread,
      notes: [
        ...thread.notes,
        partial<Note>({
          position: 5,
          voice: 'person',
          body: '',
          author: sam,
          attachments: [file],
          at: '2026-10-20T10:00:01.000Z',
        }),
      ],
    });
    const sent = outgoing({ body: '', attachments: ['att_1'], files: [file] });

    expect(withMessagesInFlight(arrived, [sent], sam)).toBe(arrived);
    expect(
      withMessagesInFlight(arrived, [{ ...sent, attachments: ['att_2'] }], sam)
        .notes,
    ).toHaveLength(3);
  });

  it('keeps a message that only repeats an older one', () => {
    const older = partial<RunNotes>({
      ...thread,
      notes: [
        ...thread.notes,
        partial<Note>({
          position: 5,
          voice: 'person',
          body: 'try again',
          author: sam,
          attachments: [],
          at: '2026-10-20T08:00:00.000Z',
        }),
      ],
    });

    expect(withMessagesInFlight(older, [outgoing()], sam).notes).toHaveLength(
      3,
    );
  });

  it('adds an answer as an answer', () => {
    expect(
      withMessagesInFlight(thread, [outgoing({ answers: true })], sam).notes.at(
        -1,
      )?.kind,
    ).toBe('answered');
  });

  it('is queued once a message on its way starts the station again', () => {
    expect(
      withMessagesInFlight(thread, [outgoing({ startsWork: true })], sam)
        .progress,
    ).toBe('queued');
  });
});

describe('followedOnAfter', () => {
  const notes = [
    { position: 0, runId: 'run_1' },
    { position: 1, runId: null },
    { position: 2, runId: 'run_2' },
  ];

  it('opens at the last note of a run that later notes follow', () => {
    expect(followedOnAfter(notes, 'run_1')).toBe(0);
  });

  it('opens nowhere for the run with the last note', () => {
    expect(followedOnAfter(notes, 'run_2')).toBeNull();
  });

  it('opens nowhere for a run without notes', () => {
    expect(followedOnAfter(notes, 'run_3')).toBeNull();
  });
});
