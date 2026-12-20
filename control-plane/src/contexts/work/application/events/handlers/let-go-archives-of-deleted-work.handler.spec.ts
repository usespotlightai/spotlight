import type { GoneArchiveHoldersPort } from '@runs/application/ports/gone-archive-holders.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { LetGoArchivesOfDeletedWork } from '@work/application/events/handlers/let-go-archives-of-deleted-work.handler';
import { RetireTaskSandbox } from '@work/application/events/handlers/retire-task-sandbox.handler';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { ChatDeleted } from '@work/domain/events/chat-deleted.event';
import { TaskDeleted } from '@work/domain/events/task-deleted.event';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { workProjections } from '@work/presentation/events/work.projections';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const TASK = TaskId.of('task_1');
const CHAT = ChatId.of('chat_1');

const deletedTask = new TaskDeleted(TASK, WORKSPACE);
const deletedChat = new ChatDeleted(
  CHAT,
  WORKSPACE,
  UserId.of('user_1'),
  TeamId.of('team_1'),
  null,
);

const projected = async (event: TaskDeleted | ChatDeleted) => {
  const holders: GoneArchiveHoldersPort = { gone: vi.fn(async () => {}) };

  for (const each of workProjections(
    partial<RetireTaskSandbox>({}),
    new LetGoArchivesOfDeletedWork(holders),
  )) {
    if (each.matches(event)) {
      await each.project(event);
    }
  }

  return holders;
};

describe('LetGoArchivesOfDeletedWork', () => {
  it('tells runs the working copy of a deleted task has no holder, in the transaction that deletes it', async () => {
    const holders = await projected(deletedTask);

    expect(holders.gone).toHaveBeenCalledExactlyOnceWith(
      WORKSPACE.value,
      WorkRequesters.taskWorkingCopyKey(TASK),
    );
  });

  it('tells runs the working copy of a deleted chat has no holder', async () => {
    const holders = await projected(deletedChat);

    expect(holders.gone).toHaveBeenCalledExactlyOnceWith(
      WORKSPACE.value,
      WorkRequesters.chatWorkingCopyKey(CHAT),
    );
  });
});
