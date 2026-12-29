import type { SessionReaderPort } from '@identity/application/ports/session-reader.port';
import type { CommandBus, QueryBus } from '@nestjs/cqrs';
import type { CollabServer } from '@platform/collab/collab-server';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskDraftCollab } from '@work/presentation/collab/task-draft.collab';
import { describe, expect, it, vi } from 'vitest';

const ADA = { id: 'user_ada', email: 'ada@example.com', name: 'Ada' };

const drafts = (person: typeof ADA | null, mayJoin: boolean) => {
  const read = vi.fn(async () => person);
  const collab = new TaskDraftCollab(
    partial<CollabServer>({}),
    partial<QueryBus>({
      execute: vi.fn(async () => mayJoin) as QueryBus['execute'],
    }),
    partial<CommandBus>({}),
    partial<SessionReaderPort>({ read }),
  );

  return { collab, read };
};

describe('TaskDraftCollab', () => {
  it('admits a signed-in person who may join the draft', async () => {
    const headers = { cookie: 'a' };

    expect(await drafts(ADA, true).collab.admit('task_1', headers)).toBe(true);
    expect(await drafts(ADA, false).collab.admit('task_1', headers)).toBe(
      false,
    );
    expect(await drafts(null, true).collab.admit('task_1', headers)).toBe(
      false,
    );
  });

  it('does not make a session last longer', async () => {
    const { collab, read } = drafts(ADA, true);

    await collab.admit('task_1', { cookie: 'a' });

    expect(read).toHaveBeenCalledExactlyOnceWith(
      { cookie: 'a' },
      { extend: false },
    );
  });
});
