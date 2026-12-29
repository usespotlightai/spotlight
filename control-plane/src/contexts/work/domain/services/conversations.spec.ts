import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { TaskNoteKind } from '@work/domain/entities/task-note.entity';
import {
  awaitsAPerson,
  conversationsOf,
  failureIn,
  hasSeenLastAskIn,
  lastAskIn,
  lastNewsIn,
  notesIn,
  pendingIn,
  reopenable,
  reviewsIn,
  stillOpen,
  unreadIn,
  worksOn,
} from '@work/domain/services/conversations';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { describe, expect, it } from 'vitest';

const at = NotePosition.of;

const trail = (...kinds: TaskNoteKind[]) => conversationsOf(kinds);

describe('conversationsOf', () => {
  it('finds nothing in a trail nobody was asked about', () => {
    expect(trail('passed', 'passed')).toEqual([]);
  });

  it('opens at the asking and closes at the moving on', () => {
    expect(trail('passed', 'asked', 'answered', 'passed')).toEqual([
      { from: at(1), to: at(3) },
    ]);
  });

  it('leaves the last one open where nothing has closed it', () => {
    expect(trail('asked', 'answered')).toEqual([{ from: at(0), to: null }]);
  });

  it('takes a follow-up as the same conversation carrying on', () => {
    expect(trail('asked', 'answered', 'asked')).toEqual([
      { from: at(0), to: null },
    ]);
  });

  it('opens a second one only after the first has closed', () => {
    expect(trail('asked', 'passed', 'asked')).toEqual([
      { from: at(0), to: at(1) },
      { from: at(2), to: null },
    ]);
  });

  it('ignores a moving on that closed nothing', () => {
    expect(trail('passed', 'asked', 'passed', 'passed')).toEqual([
      { from: at(1), to: at(2) },
    ]);
  });
});

describe('stillOpen', () => {
  it('is open while nothing has closed it', () => {
    expect(stillOpen({ from: 0, to: null })).toBe(true);
  });

  it('does not once something has', () => {
    expect(stillOpen({ from: 0, to: 2 })).toBe(false);
  });
});

describe('unreadIn', () => {
  const unseen = { kind: 'asked' as const, readAt: null };

  it('counts an unread ask while its task is unfinished', () => {
    expect(unreadIn({ notes: [unseen] }, false)).toBe(true);
  });

  it('counts no ask of a finished task as unread', () => {
    expect(unreadIn({ notes: [unseen] }, true)).toBe(false);
  });
});

describe('hasSeenLastAskIn', () => {
  const [ADA, BEA, CY] = ['ada', 'bea', 'cy'].map((each) => UserId.of(each));
  const asked = (readBy: UserId | null = null) => ({
    kind: 'asked' as const,
    readBy: readBy?.value ?? null,
    authorId: null,
    failure: null,
  });
  const by = (kind: 'answered' | 'passed' | 'reopened', person: UserId) => ({
    kind,
    readBy: null,
    authorId: person.value,
    failure: null,
  });
  const failedIn = (source: string) => ({
    kind: 'message' as const,
    readBy: null,
    authorId: null,
    failure: { source, code: 'loop' },
  });
  const seen = (
    notes: Parameters<typeof hasSeenLastAskIn>[0],
    person: UserId,
    isOnHold = false,
  ) => hasSeenLastAskIn(notes, person, isOnHold);

  it('is so for who opened the question first', () => {
    expect(seen([asked(ADA)], ADA)).toBe(true);
    expect(seen([asked(ADA)], BEA)).toBe(false);
    expect(seen([asked()], ADA)).toBe(false);
  });

  it('is so for who opened the conversation again, as for who opened the question', () => {
    const notes = [asked(ADA), by('passed', CY), by('reopened', BEA)];

    expect(seen(notes, BEA)).toBe(true);
    expect(seen(notes, ADA)).toBe(true);
    expect(seen(notes, CY)).toBe(false);
  });

  it('is so only for the last one who opened it again', () => {
    const notes = [
      asked(),
      by('passed', CY),
      by('reopened', BEA),
      by('passed', CY),
      by('reopened', ADA),
    ];

    expect(seen(notes, ADA)).toBe(true);
    expect(seen(notes, BEA)).toBe(false);
  });

  it('is not so once something else is asked', () => {
    const notes = [asked(ADA), by('passed', CY), by('reopened', BEA), asked()];

    expect(seen(notes, BEA)).toBe(false);
    expect(seen(notes, ADA)).toBe(false);
  });

  it('is not so for who opened it again before it failed, and is so for who does after', () => {
    const notes = [
      asked(),
      by('passed', ADA),
      by('reopened', ADA),
      failedIn('run'),
    ];

    expect(seen(notes, ADA)).toBe(false);
    expect(seen([...notes, by('passed', BEA), by('reopened', BEA)], BEA)).toBe(
      true,
    );
  });

  it('stays so while the task is on hold and a hook reports a failure, and not once the run fails', () => {
    const notes = [asked(), by('passed', ADA), by('reopened', ADA)];
    const hookFailed = [...notes, failedIn('hook:notify')];

    expect(seen(hookFailed, ADA, true)).toBe(true);
    expect(seen(hookFailed, ADA)).toBe(false);
    expect(seen([...notes, failedIn('run')], ADA, true)).toBe(false);
    expect(
      seen([...notes, failedIn('run'), failedIn('hook:notify')], ADA, true),
    ).toBe(false);
  });

  it('is so for nobody where nothing was asked', () => {
    expect(seen([], ADA)).toBe(false);
  });
});

describe('reopenable', () => {
  const resolvedByAPerson = { form: 'resolved' as const, byAPerson: true };

  it('reopens the last conversation where a person resolved it', () => {
    expect(
      reopenable(at(2), { from: at(2), to: at(4) }, resolvedByAPerson),
    ).toBe(true);
  });

  it('does not reopen a conversation a later one followed', () => {
    expect(
      reopenable(at(0), { from: at(2), to: at(4) }, resolvedByAPerson),
    ).toBe(false);
    expect(reopenable(at(2), { from: at(2), to: null }, null)).toBe(false);
    expect(reopenable(at(2), null, null)).toBe(false);
  });

  it('does not reopen a conversation a station or a pass closed', () => {
    expect(
      reopenable(
        at(2),
        { from: at(2), to: at(4) },
        { form: 'resolved', byAPerson: false },
      ),
    ).toBe(false);
    expect(
      reopenable(
        at(2),
        { from: at(2), to: at(4) },
        { form: 'words', byAPerson: true },
      ),
    ).toBe(false);
  });
});

describe('notesIn', () => {
  const trail = ['a', 'b', 'c', 'd'];

  it('covers the note that opened it through the one that closed it', () => {
    expect(notesIn({ from: at(1), to: at(2) }, trail)).toEqual(['b', 'c']);
  });

  it('runs to the end of the trail while it is still open', () => {
    expect(notesIn({ from: at(1), to: null }, trail)).toEqual(['b', 'c', 'd']);
  });
});

describe('pendingIn', () => {
  const note = (kind: TaskNoteKind) => ({ kind });

  it('finds the one a person has not answered yet', () => {
    expect(
      pendingIn(
        (['passed', 'asked', 'message'] satisfies TaskNoteKind[]).map(note),
      ),
    ).toEqual({
      from: at(1),
      to: null,
    });
  });

  it('finds nothing pending where the person already answered', () => {
    expect(
      pendingIn((['asked', 'answered'] satisfies TaskNoteKind[]).map(note)),
    ).toBeNull();
  });

  it('finds nothing pending where the task has moved on since', () => {
    expect(
      pendingIn((['asked', 'passed'] satisfies TaskNoteKind[]).map(note)),
    ).toBeNull();
  });

  it('finds nothing pending where nobody was ever asked', () => {
    expect(pendingIn([note('passed')])).toBeNull();
  });
});

describe('reviewsIn', () => {
  const note = (kind: TaskNoteKind, runId: string | null = null) => ({
    kind,
    runId: runId === null ? null : RunId.of(runId),
  });

  const reviewed = (notes: readonly ReturnType<typeof note>[]) =>
    reviewsIn(notes).map(
      ({ runId, ...review }) => [runId.value, review] as const,
    );

  it('keeps the answer pending where nobody has given one', () => {
    expect([...reviewed([note('asked', 'run_1')])]).toEqual([
      ['run_1', { from: at(0), state: 'pending' }],
    ]);
  });

  it('points a later ask at the conversation it joined', () => {
    expect([
      ...reviewed([
        note('asked', 'run_1'),
        note('answered'),
        note('asked', 'run_2'),
      ]),
    ]).toEqual([
      ['run_1', { from: at(0), state: 'answered' }],
      ['run_2', { from: at(0), state: 'pending' }],
    ]);
  });

  it('opens a new one where the task moved on in between', () => {
    expect([
      ...reviewed([
        note('asked', 'run_1'),
        note('passed'),
        note('asked', 'run_2'),
      ]),
    ]).toEqual([
      ['run_1', { from: at(0), state: 'moved-on' }],
      ['run_2', { from: at(2), state: 'pending' }],
    ]);
  });

  it('counts as answered once a person answers, before the task moves on', () => {
    expect([...reviewed([note('asked', 'run_1'), note('answered')])]).toEqual([
      ['run_1', { from: at(0), state: 'answered' }],
    ]);
  });

  it('says the task moved on where it left an asking without an answer', () => {
    expect([
      ...reviewed([note('asked', 'run_1'), note('passed', 'run_2')]),
    ]).toEqual([['run_1', { from: at(0), state: 'moved-on' }]]);
  });

  it('keeps an asking answered when the task moves on after the answer', () => {
    expect([
      ...reviewed([
        note('asked', 'run_1'),
        note('answered'),
        note('passed', 'run_2'),
      ]),
    ]).toEqual([['run_1', { from: at(0), state: 'answered' }]]);
  });

  it('does not take the answer to a later asking for an earlier one', () => {
    expect([
      ...reviewed([
        note('asked', 'run_1'),
        note('passed'),
        note('asked', 'run_2'),
        note('answered'),
      ]),
    ]).toEqual([
      ['run_1', { from: at(0), state: 'moved-on' }],
      ['run_2', { from: at(2), state: 'answered' }],
    ]);
  });

  it('keeps each run apart', () => {
    const reviews = new Map(
      reviewed([
        note('asked', 'run_1'),
        note('answered'),
        note('passed', 'run_2'),
        note('asked', 'run_3'),
      ]),
    );

    expect(reviews.get('run_1')).toEqual({ from: at(0), state: 'answered' });
    expect(reviews.get('run_3')).toEqual({ from: at(3), state: 'pending' });
  });

  it('finds nothing where no run asked', () => {
    expect([...reviewed([note('passed', 'run_1')])]).toEqual([]);
  });
});

describe('awaitsAPerson', () => {
  const note = (kind: TaskNoteKind) => ({ kind });

  it('waits once something was put to a person', () => {
    expect(awaitsAPerson([note('asked')])).toBe(true);
  });

  it('stops waiting once they answer', () => {
    expect(awaitsAPerson([note('asked'), note('answered')])).toBe(false);
  });

  it('stops waiting once the task moved on', () => {
    expect(awaitsAPerson([note('asked'), note('passed')])).toBe(false);
  });

  it('waits again where a later run asked something new', () => {
    expect(
      awaitsAPerson([
        note('asked'),
        note('answered'),
        note('passed'),
        note('asked'),
      ]),
    ).toBe(true);
  });

  it('does not wait where nothing was asked', () => {
    expect(awaitsAPerson([note('passed')])).toBe(false);
  });

  it('waits exactly while the review of the last asking is pending', () => {
    const trails: TaskNoteKind[][] = [
      ['asked'],
      ['asked', 'answered'],
      ['asked', 'passed'],
      ['asked', 'passed', 'reopened'],
      ['asked', 'answered', 'passed', 'reopened'],
      ['asked', 'passed', 'asked'],
    ];

    for (const kinds of trails) {
      const notes = kinds.map((kind) => ({
        kind,
        runId: kind === 'asked' ? RunId.of('run_1') : null,
      }));

      const reviews = reviewsIn(notes);

      expect(awaitsAPerson(notes)).toBe(
        reviews[reviews.length - 1]?.state === 'pending',
      );
    }
  });
});

describe('worksOn', () => {
  const note = (kind: TaskNoteKind) => ({ kind });

  it('works while a run is on the task', () => {
    expect(worksOn(true, [note('passed')])).toBe(true);
  });

  it('does not work while it waits on a person', () => {
    expect(worksOn(true, [note('asked')])).toBe(false);
  });

  it('does not work without a run', () => {
    expect(worksOn(false, [])).toBe(false);
  });
});

describe('lastAskIn', () => {
  it('finds the last time the station asked', () => {
    expect(
      lastAskIn([
        { kind: 'asked', at: 1 },
        { kind: 'answered', at: 2 },
        { kind: 'asked', at: 3 },
        { kind: 'answered', at: 4 },
      ] as const),
    ).toEqual({ kind: 'asked', at: 3 });
  });

  it('finds nothing where nobody was asked', () => {
    expect(lastAskIn([{ kind: 'passed' }] as const)).toBeNull();
  });
});

describe('lastNewsIn', () => {
  const note = (kind: TaskNoteKind, failure: string | null = null) => ({
    kind,
    failure: failure === null ? null : { source: failure, code: 'loop' },
  });
  const [NOTIFY, AUDIT] = ['hook:notify', 'hook:audit'];
  const newest = (
    notes: readonly ReturnType<typeof note>[],
    isOnHold = false,
  ) => {
    const news = lastNewsIn(notes, isOnHold);

    return news && notes.indexOf(news);
  };

  it('is what was asked last, whatever people say about it', () => {
    expect(
      newest([note('asked'), note('answered'), note('asked'), note('message')]),
    ).toBe(2);
  });

  it('is a failure that is told while a question waits', () => {
    expect(newest([note('asked'), note('message', NOTIFY)])).toBe(1);
    expect(newest([note('asked', NOTIFY), note('message', AUDIT)])).toBe(1);
  });

  it('is no failure that has happened since the question', () => {
    expect(
      newest([
        note('asked'),
        note('message', NOTIFY),
        note('message', AUDIT),
        note('message', NOTIFY),
        note('message', AUDIT),
      ]),
    ).toBe(2);
    expect(newest([note('asked', NOTIFY), note('message', NOTIFY)])).toBe(0);
  });

  it('is a failure of before that comes again after a later question, or after somebody opened the conversation again', () => {
    const before = [note('asked'), note('message', NOTIFY)];

    expect(
      newest([
        ...before,
        note('answered'),
        note('asked'),
        note('message', NOTIFY),
      ]),
    ).toBe(4);
    expect(
      newest([
        ...before,
        note('passed'),
        note('reopened'),
        note('message', NOTIFY),
      ]),
    ).toBe(4);
  });

  it('is no failure of a hook while the task is on hold, and is one of the run', () => {
    const failed = [note('asked'), note('message', 'run')];

    expect(newest([...failed, note('message', NOTIFY)], true)).toBe(1);
  });

  it('is no failure of a hook that happened on hold and comes again', () => {
    const failed = [note('asked'), note('message', NOTIFY)];

    expect(newest([...failed, note('message', NOTIFY)], true)).toBe(0);
    expect(newest([...failed, note('message', NOTIFY)])).toBe(1);
  });

  it('is nothing where nobody was asked', () => {
    expect(newest([note('message', NOTIFY)])).toBeNull();
  });
});

describe('failureIn', () => {
  const note = (kind: TaskNoteKind, failure: string | null = null) => ({
    kind,
    failure,
  });

  it('is the failure that was told last, whatever people say about it', () => {
    expect(
      failureIn([
        note('asked', 'exited'),
        note('message', 'looped'),
        note('message'),
        note('answered'),
      ]),
    ).toBe('looped');
  });

  it('is a failure that is told while a question waits', () => {
    expect(failureIn([note('asked'), note('message', 'looped')])).toBe(
      'looped',
    );
  });

  it('is nothing once a later question asks for something else', () => {
    const asked = [note('asked', 'exited'), note('answered'), note('asked')];

    expect(failureIn([...asked, note('message')])).toBeNull();
    expect(failureIn([...asked, note('asked', 'exited')])).toBe('exited');
    expect(failureIn([...asked, note('message', 'exited')])).toBe('exited');
  });

  it('is nothing where the conversation is not about a failure', () => {
    expect(failureIn([note('asked'), note('asked')])).toBeNull();
  });
});
