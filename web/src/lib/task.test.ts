import { describe, expect, it } from 'vitest';

import {
  blockedByNote,
  blockerCandidates,
  configurationChangedNote,
  handMoveDenial,
  handMoveHint,
  mayLand,
  moveOptionsFor,
  placed,
  stopsRun,
  type Task,
  taskUrl,
} from '@/lib/task';

const task = (
  id: string,
  stationId: string,
  handMoves: Task['handMoves'] = [],
): Task => ({
  id,
  stationId,
  revision: 0,
  title: id,
  description: null,
  attachments: [],
  createdAt: '2026-08-04T09:15:00.000Z',
  progress: null,
  awaitingReview: null,
  waitingForYou: false,
  yourMessage: 'message',
  finished: false,
  createdBy: null,
  assignee: null,
  pullRequests: [],
  note: null,
  source: null,
  origin: 'person',
  hold: null,
  runNotStarted: null,
  handMoves,
  blockedBy: [],
  blocks: [],
  related: [],
  blockable: false,
  startsOver: false,
  configurationChanged: [],
});

const board = [task('a', 'triage'), task('b', 'triage'), task('c', 'spec')];

const titles = (tasks: readonly Task[]) =>
  tasks.map((each) => `${each.id}@${each.stationId}`);

describe('placed', () => {
  it('drops a task after the one it was let go over', () => {
    expect(titles(placed(board, 'a', 'triage', 'b'))).toEqual([
      'b@triage',
      'a@triage',
      'c@spec',
    ]);
  });

  it('drops a task at the top of its station when it follows nothing', () => {
    expect(titles(placed(board, 'b', 'triage', null))).toEqual([
      'b@triage',
      'a@triage',
      'c@spec',
    ]);
  });

  it('carries a task into another station', () => {
    expect(titles(placed(board, 'a', 'spec', 'c'))).toEqual([
      'b@triage',
      'c@spec',
      'a@spec',
    ]);
  });

  it('lands at the top of an empty station', () => {
    expect(titles(placed(board, 'a', 'review', null))).toEqual([
      'b@triage',
      'c@spec',
      'a@review',
    ]);
  });

  it('leaves the board alone for a task it does not have', () => {
    expect(titles(placed(board, 'missing', 'triage', null))).toEqual(
      titles(board),
    );
  });
});

const backlog = { id: 'backlog', name: 'Backlog', kind: 'backlog' } as const;
const spec = { id: 'spec', name: 'Spec', kind: 'work' } as const;
const build = { id: 'build', name: 'Build', kind: 'work' } as const;
const completed = {
  id: 'completed',
  name: 'Completed',
  kind: 'completed',
} as const;
const stations = [backlog, spec, build, completed];

const allowed = (
  stationId: string,
  skips: string[] = [],
  sendsBack = false,
  reroutes = false,
) => ({
  stationId,
  denial: null,
  skips,
  sendsBack,
  reroutes,
});

const denied = (
  stationId: string,
  denial: NonNullable<Task['handMoves'][number]['denial']>,
) => ({ stationId, denial, skips: [], sendsBack: false, reroutes: false });

describe('mayLand', () => {
  it('lets a task land only where the server says a person may move it', () => {
    const at = task('a', 'spec', [
      allowed('backlog'),
      allowed('spec'),
      denied('build', 'between-work-stations'),
      allowed('completed'),
    ]);

    expect(mayLand(at, 'backlog')).toBe(true);
    expect(mayLand(at, 'spec')).toBe(true);
    expect(mayLand(at, 'build')).toBe(false);
  });

  it('lands nothing at a station the server does not name', () => {
    expect(mayLand(task('a', 'spec'), 'elsewhere')).toBe(false);
  });
});

describe('handMoveHint', () => {
  it('names the stations a move skips', () => {
    expect(handMoveHint(allowed('build', ['spec']), stations)).toBe(
      'Skips Spec',
    );
    expect(
      handMoveHint(allowed('completed', ['spec', 'build']), stations),
    ).toBe('Skips Spec and Build');
    expect(handMoveHint(allowed('backlog'), stations)).toBeNull();
  });

  it('says that a person moves a maintenance task off its station by hand (R7-6)', () => {
    expect(handMoveHint(allowed('build', [], false, true), stations)).toBe(
      'Reroutes this maintenance task',
    );
  });

  it('says that a move sends the task back with a reason', () => {
    expect(handMoveHint(allowed('spec', [], true), stations)).toBe(
      'Sends the task back with a reason',
    );
  });

  it('says why a move is not open', () => {
    expect(
      handMoveHint(denied('build', 'between-work-stations'), stations),
    ).toBe('Only a run can move the task here');
    expect(handMoveHint(denied('spec', 'out-of-completed'), stations)).toBe(
      'Completed tasks stay complete',
    );
  });
});

describe('handMoveDenial', () => {
  it('says why a task can go nowhere else', () => {
    expect(
      handMoveDenial(
        task('a', 'completed', [
          denied('backlog', 'out-of-completed'),
          denied('spec', 'out-of-completed'),
          allowed('completed'),
        ]),
      ),
    ).toBe('Completed tasks stay complete');
  });

  it('says nothing while some move is open', () => {
    expect(
      handMoveDenial(
        task('a', 'spec', [
          allowed('backlog'),
          denied('build', 'between-work-stations'),
        ]),
      ),
    ).toBeNull();
  });
});

describe('stopsRun', () => {
  const running: Task = { ...task('a', 'spec'), progress: 'in-progress' };

  it('stops the run of a task in progress that moves to the completed station', () => {
    expect(stopsRun(stations, running, 'completed')).toBe(true);
  });

  it('stops nothing for a task that no run works', () => {
    expect(stopsRun(stations, task('a', 'spec'), 'completed')).toBe(false);
    expect(
      stopsRun(stations, { ...running, progress: 'queued' }, 'completed'),
    ).toBe(false);
  });

  it('stops nothing for a move to any other station', () => {
    expect(stopsRun(stations, running, 'backlog')).toBe(false);
    expect(stopsRun(stations, running, 'spec')).toBe(false);
  });
});

describe('moveOptionsFor', () => {
  const names = (tasks: Task[], selected: string[]) =>
    moveOptionsFor(stations, tasks, selected).map((each) => each.name);

  it('offers the first work station and completed for work waiting in the backlog', () => {
    expect(
      names(
        [task('a', 'backlog', [allowed('spec'), allowed('completed')])],
        ['a'],
      ),
    ).toEqual(['Spec', 'Completed']);
  });

  it('offers the backlog and completed for work further along', () => {
    expect(
      names(
        [
          task('a', 'build', [allowed('backlog'), allowed('completed')]),
          task('b', 'backlog', [allowed('completed')]),
        ],
        ['a', 'b'],
      ),
    ).toEqual(['Backlog', 'Completed']);
  });

  it('offers nothing for a completed task', () => {
    expect(
      names(
        [
          task('a', 'completed', [
            denied('backlog', 'out-of-completed'),
            denied('spec', 'out-of-completed'),
          ]),
        ],
        ['a'],
      ),
    ).toEqual([]);
  });

  it('offers only completed once a completed task is picked with others', () => {
    expect(
      names(
        [
          task('a', 'build', [allowed('backlog'), allowed('completed')]),
          task('b', 'completed', [denied('backlog', 'out-of-completed')]),
        ],
        ['a', 'b'],
      ),
    ).toEqual(['Completed']);
  });

  it('leaves out a move the server denies', () => {
    expect(
      names(
        [
          task('a', 'spec', [
            allowed('backlog'),
            denied('completed', 'on-hold'),
          ]),
        ],
        ['a'],
      ),
    ).toEqual(['Backlog']);
  });

  it('offers nothing until something is picked', () => {
    expect(names([task('a', 'build')], [])).toEqual([]);
  });
});

describe('a task blocked by others', () => {
  const blocked = (titles: readonly string[]): Task => ({
    ...task('d', 'backlog'),
    blockedBy: titles.map((title) => ({
      id: `id_${title}`,
      title,
      teamId: 'team_1',
      station: null,
    })),
  });

  it('names each task it is blocked by, and when it starts', () => {
    expect(blockedByNote(blocked(['Web 1/4', 'Web 2/4']))).toEqual({
      title: 'Blocked',
      body: 'This task starts once all blocking tasks are complete.',
      list: { title: 'Blocked by', items: ['Web 1/4', 'Web 2/4'] },
    });
    expect(blockedByNote(blocked([]))).toBeNull();
  });

  it('says why it cannot be moved on by hand', () => {
    expect(handMoveHint(denied('triage', 'blocked'), [])).toBe(
      'Waits for blocking tasks to finish',
    );
  });

  it('offers as blockers the other tasks of the board it is not linked to yet', () => {
    const linked = (id: string) => ({
      id,
      title: id,
      teamId: 'team_1',
      station: null,
    });

    expect(
      blockerCandidates(
        {
          ...task('a', 'backlog'),
          blockedBy: [linked('b')],
          blocks: [linked('c')],
        },
        [
          task('a', 'backlog'),
          task('b', 'triage'),
          task('c', 'backlog'),
          task('d', 'triage'),
        ],
      ).map((each) => each.id),
    ).toEqual(['d']);
  });

  it('keeps the title of a task on a team the person does not see to that team', () => {
    expect(
      blockedByNote({
        blockedBy: [{ id: 'x', title: null, teamId: 'team_2', station: null }],
      })?.list?.items,
    ).toEqual(['A task on another team']);
  });
});

describe('taskUrl', () => {
  it('links to the task itself, without the query or hash of the page', () => {
    expect(
      taskUrl('https://app.test', 'acme', 'team_1', 'task_1', '/elsewhere'),
    ).toBe('https://app.test/w/acme/team/team_1/tasks/task_1');
  });

  it('falls back to the current path, still without query or hash', () => {
    expect(
      taskUrl('https://app.test', undefined, 'team_1', 'task_1', '/w/a/x'),
    ).toBe('https://app.test/w/a/x');
  });
});

describe('configurationChangedNote', () => {
  it('says nothing when nothing changed', () => {
    expect(configurationChangedNote([])).toBeNull();
  });

  it('names what changed, and what answering and starting over each do', () => {
    expect(configurationChangedNote(['image'])).toBe(
      'The runner image changed after this run started. Replying continues the original run.',
    );
    expect(configurationChangedNote(['image', 'setup', 'prompt'])).toContain(
      'The runner image, a repository’s setup and the station’s prompt changed',
    );
  });
});
