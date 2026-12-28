import { movedIn } from '@work/infrastructure/persistence/drizzle/readers/task-trail';
import { describe, expect, it } from 'vitest';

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
