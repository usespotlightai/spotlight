import {
  type InboxPart,
  type InboxPartKind,
  TaskInbox,
} from '@work/domain/services/task-inbox';
import { describe, expect, it } from 'vitest';

const at = (minute: number) =>
  new Date(`2026-11-27T09:${String(minute).padStart(2, '0')}:00.000Z`);

const part = (
  kind: InboxPartKind,
  minute: number,
  overrides: Partial<InboxPart> = {},
): InboxPart => ({
  kind,
  open: true,
  waits: true,
  unread: true,
  asks: 1,
  unreadSince: at(minute),
  arrivedAt: at(minute),
  interactedAt: at(minute),
  resolvedAt: null,
  resolvable: true,
  reopenable: false,
  ...overrides,
});

const answered = (each: InboxPart, minute: number): InboxPart => ({
  ...each,
  open: false,
  waits: false,
  unread: false,
  unreadSince: null,
  resolvedAt: at(minute),
  interactedAt: at(minute),
  resolvable: false,
  reopenable: true,
});

const alerts = [part('alert', 1), part('alert', 2), part('alert', 3)];

describe('TaskInbox.standingOf', () => {
  it('counts three station alerts and a station question on one task as four unread', () => {
    expect(
      TaskInbox.standingOf([...alerts, part('question', 4)]),
    ).toMatchObject({ unreadCount: 4, resolved: false, listedAsOpen: true });
  });

  it('lowers the count as the questions are answered, and resolves once the last one is', () => {
    const [first, second, third] = alerts;

    expect(
      TaskInbox.standingOf([answered(first, 5), second, third]),
    ).toMatchObject({ unreadCount: 2, resolved: false });
    expect(
      TaskInbox.standingOf([answered(first, 5), answered(second, 6), third]),
    ).toMatchObject({ unreadCount: 1, resolved: false });
    expect(
      TaskInbox.standingOf([
        answered(first, 5),
        answered(second, 6),
        answered(third, 7),
      ]),
    ).toMatchObject({
      unreadCount: 0,
      resolved: true,
      listedAsOpen: false,
      resolvedAt: at(7),
    });
  });

  it('opens again when something new arrives, and takes its time as the latest arrival', () => {
    const done = alerts.map((each, place) => answered(each, 10 + place));

    expect(TaskInbox.standingOf([...done, part('alert', 20)])).toMatchObject({
      unreadCount: 1,
      resolved: false,
      listedAsOpen: true,
      arrivedAt: at(20),
    });
  });

  it('keeps a task listed while a closed conversation on it is still unread', () => {
    expect(
      TaskInbox.standingOf([part('question', 1, { open: false })]),
    ).toMatchObject({ resolved: true, listedAsOpen: true, unreadCount: 1 });
  });

  it('previews a station question before newer station alerts, since it blocks the line', () => {
    expect(
      TaskInbox.standingOf([part('question', 1), ...alerts]),
    ).toMatchObject({ latest: { kind: 'question', count: 1 } });
  });

  it('counts one per unread part of the task, and previews how many are of the newest kind', () => {
    const alert = part('alert', 1);
    const laterAlert = part('alert', 2);
    const memories = part('memories', 3);

    expect(TaskInbox.standingOf([alert, laterAlert, memories])).toMatchObject({
      unreadCount: 3,
      latest: { kind: 'memories', count: 1 },
    });
    expect(TaskInbox.standingOf([alert, laterAlert])).toMatchObject({
      unreadCount: 2,
      latest: { kind: 'alert', count: 2 },
    });
  });

  it('previews a station question before newer task proposals, since proposals do not block the line', () => {
    expect(TaskInbox.blocksTheLine('proposals')).toBe(false);
    expect(
      TaskInbox.standingOf([
        part('question', 1),
        part('proposals', 2, { asks: 2 }),
      ]),
    ).toMatchObject({
      unreadCount: 3,
      latest: { kind: 'question', count: 1 },
    });
  });

  it('previews nothing once nothing waits', () => {
    expect(
      TaskInbox.standingOf(alerts.map((each) => answered(each, 9))),
    ).toMatchObject({ latest: null });
  });

  it('previews what still waits once everything is read, not a conversation whose run works on the answer', () => {
    const working = part('question', 1, {
      unread: false,
      unreadSince: null,
      waits: false,
    });
    const memories = part('memories', 5, { unread: false, unreadSince: null });

    expect(TaskInbox.standingOf([working, memories])).toMatchObject({
      unreadCount: 0,
      latest: { kind: 'memories', count: 1 },
    });
    expect(TaskInbox.standingOf([working])).toMatchObject({ latest: null });
  });

  it('can be resolved while anything open in it can be', () => {
    expect(
      TaskInbox.standingOf([
        part('question', 1, { resolvable: false }),
        part('alert', 2),
      ])?.resolvable,
    ).toBe(true);
  });

  it('has no standing without parts', () => {
    expect(TaskInbox.standingOf([])).toBeNull();
  });
});

describe('TaskInbox.anchorOf', () => {
  it('opens on the open conversation', () => {
    const open = part('question', 1);

    expect(
      TaskInbox.anchorOf([
        part('question', 0, { open: false }),
        open,
        part('alert', 3),
      ]),
    ).toBe(open);
  });

  it('opens on the newest conversation when none is open', () => {
    const newest = part('failure', 2, { open: false });

    expect(
      TaskInbox.anchorOf([
        part('question', 1, { open: false }),
        newest,
        part('alert', 3),
      ]),
    ).toBe(newest);
  });

  it('opens on the newest request on a task with no conversation', () => {
    expect(TaskInbox.anchorOf(alerts)).toBe(alerts[2]);
  });
});

describe('TaskInbox.firstUnread', () => {
  it('finds the part with the oldest note not seen yet', () => {
    expect(
      TaskInbox.firstUnread([
        part('alert', 3),
        part('question', 2, { unread: false, unreadSince: null }),
        part('alert', 1),
      ]),
    ).toMatchObject({ arrivedAt: at(1) });
  });

  it('opens on a conversation whose first unread ask came before a station alert, though it asked again since', () => {
    const conversation = part('question', 9, { unreadSince: at(1) });

    expect(TaskInbox.firstUnread([part('alert', 5), conversation])).toBe(
      conversation,
    );
  });
});

describe('TaskInbox.toResolve', () => {
  it('resolves everything open that the person may resolve', () => {
    const blocked = part('question', 1, { resolvable: false });
    const done = answered(part('alert', 2), 3);
    const waiting = part('alert', 4);

    expect(TaskInbox.toResolve([blocked, done, waiting])).toEqual([waiting]);
  });
});

describe('TaskInbox.toReopen', () => {
  it('reopens what a person resolved, not what was answered where it was asked', () => {
    const settled = {
      ...answered(part('alert', 1), 2),
      reopenable: false,
    };
    const resolvedOne = answered(part('alert', 3), 9);
    const resolvedTwo = answered(part('memories', 4), 9);

    expect(TaskInbox.toReopen([settled, resolvedOne, resolvedTwo])).toEqual([
      resolvedOne,
      resolvedTwo,
    ]);
  });

  it('reopens nothing while something is still open', () => {
    expect(
      TaskInbox.toReopen([answered(part('alert', 1), 2), part('question', 3)]),
    ).toEqual([]);
  });

  it('reopens nothing that cannot be reopened', () => {
    expect(
      TaskInbox.toReopen([
        { ...answered(part('question', 1), 2), reopenable: false },
      ]),
    ).toEqual([]);
  });
});

describe('TaskInbox kinds', () => {
  it('names each inbox request by what it asks', () => {
    expect(TaskInbox.kindOfRequest('memories')).toBe('memories');
    expect(TaskInbox.kindOfRequest('alert')).toBe('alert');
  });

  it('says only a station question and a failed run block the line', () => {
    expect(TaskInbox.blocksTheLine('question')).toBe(true);
    expect(TaskInbox.blocksTheLine('failure')).toBe(true);
    expect(TaskInbox.blocksTheLine('alert')).toBe(false);
    expect(TaskInbox.blocksTheLine('memories')).toBe(false);
  });

  it('holds an open conversation while the task is on the line, and a closed one for its assignee', () => {
    expect(
      TaskInbox.holdsConversation(
        { open: true, withAgent: false },
        { finished: false },
        'team',
      ),
    ).toBe(true);
    expect(
      TaskInbox.holdsConversation(
        { open: true, withAgent: false },
        { finished: true },
        'team',
      ),
    ).toBe(false);
    expect(
      TaskInbox.holdsConversation(
        { open: false, withAgent: false },
        { finished: true },
        'assignee',
      ),
    ).toBe(true);
    expect(
      TaskInbox.holdsConversation(
        { open: false, withAgent: false },
        { finished: false },
        'team',
      ),
    ).toBe(false);
  });

  it('leaves a question with the agent that follows the task, also after its answer', () => {
    const answered = { kind: 'answered', agent: 'agent_juno' } as const;

    expect(TaskInbox.isWithAgent('agent_juno', true, null)).toBe(true);
    expect(TaskInbox.isWithAgent('agent_juno', false, answered)).toBe(true);
    expect(TaskInbox.isWithAgent('agent_milo', false, answered)).toBe(false);
    expect(TaskInbox.isWithAgent(null, false, answered)).toBe(false);
    expect(
      TaskInbox.isWithAgent('agent_juno', false, {
        kind: 'asked',
        agent: null,
      }),
    ).toBe(false);
  });

  it('does not ask people yet while an agent can still answer', () => {
    expect(
      TaskInbox.holdsConversation(
        { open: true, withAgent: true },
        { finished: false },
        'assignee',
      ),
    ).toBe(false);
  });
});
