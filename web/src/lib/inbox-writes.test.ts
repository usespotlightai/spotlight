import { describe, expect, it } from 'vitest';

import type { InboxChat, InboxEntry } from '@/lib/inbox';
import {
  inOneConversation,
  type NewInboxWrite,
  seenOf,
  stillToResolve,
} from '@/lib/inbox-writes';
import { partial } from '@/test/partial';

type InboxTask = Extract<InboxEntry, { kind: 'task' }>;

describe('what the person saw of an inbox entry', () => {
  const chat = (over: Partial<InboxChat> = {}) =>
    partial<InboxChat>({
      kind: 'chat',
      askedAt: '2026-12-23T09:00:00.000Z',
      progress: 'in-progress',
      openProposals: 0,
      unread: true,
      ...over,
    });

  it('changes when the agent has answered', () => {
    expect(seenOf(chat({ progress: null }))).not.toBe(seenOf(chat()));
  });

  it('stays when the person only read it', () => {
    expect(seenOf(chat({ unread: false }))).toBe(seenOf(chat()));
  });
});

describe('a resolve of a task that is sent late', () => {
  const task = (open: readonly string[], askedAt = 'monday') =>
    partial<InboxTask>({
      kind: 'task',
      askedAt,
      parts: ['ask_1', 'ask_2', 'ask_3'].map((id) =>
        partial<InboxTask['parts'][number]>({ id, open: open.includes(id) }),
      ),
    });
  const resolve = {
    seen: seenOf(task(['ask_1', 'ask_2'])),
    requestIds: ['ask_1', 'ask_2'],
    openIds: ['ask_1', 'ask_2'],
  };

  it('resolves only what is still open', () => {
    expect(stillToResolve(task(['ask_2']), resolve)).toEqual(['ask_2']);
  });

  it('leaves alone what was open and what the person cannot resolve', () => {
    expect(
      stillToResolve(task(['ask_1', 'ask_2']), {
        ...resolve,
        requestIds: ['ask_1'],
      }),
    ).toEqual(['ask_1']);
  });

  it('is held back when the task asks something new', () => {
    expect(stillToResolve(task(['ask_1', 'ask_3']), resolve)).toBeNull();
    expect(stillToResolve(task(['ask_1'], 'tuesday'), resolve)).toBeNull();
  });
});

describe('inOneConversation', () => {
  const message = {
    body: 'Hi',
    attachments: [],
    files: [],
    after: 0,
    sentAt: 0,
  };
  const answer: NewInboxWrite = {
    ...message,
    kind: 'answer',
    slug: 'acme',
    itemId: 'item_1',
    taskId: 'task_1',
  };
  const toRun = (taskId?: string): NewInboxWrite => ({
    ...message,
    kind: 'run-message',
    teamId: 'team_1',
    runId: 'run_1',
    taskId,
  });

  it('is true for an answer and a message about the same task', () => {
    expect(inOneConversation(toRun('task_1'), answer)).toBe(true);
    expect(inOneConversation(toRun('task_2'), answer)).toBe(false);
    expect(inOneConversation(toRun(), toRun())).toBe(true);
  });
});
