import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { DeleteTaskDraft } from '@work/application/events/handlers/delete-task-draft.handler';
import { DeleteTaskInboxRequests } from '@work/application/events/handlers/delete-task-inbox-requests.handler';
import { DeleteTaskProposals } from '@work/application/events/handlers/delete-task-proposals.handler';
import type { TaskDraftStatesPort } from '@work/application/ports/task-draft-states.port';
import type { InboxRequest } from '@work/domain/aggregates/inbox-request.aggregate';
import { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';
import { TaskDeleted } from '@work/domain/events/task-deleted.event';
import type { InboxRequestRepository } from '@work/domain/repositories/inbox-request.repository';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';
import { InboxRequestId } from '@work/domain/value-objects/inbox-request-id.vo';
import { describe, expect, it, vi } from 'vitest';

const TASK = TaskId.of('task_1');
const deleted = new TaskDeleted(TASK, WorkspaceId.of('ws_1'));

describe('a deleted task’s inbox requests', () => {
  it('are each removed as they were read', async () => {
    const requests = ['one', 'two'].map((id) =>
      partial<InboxRequest>({ id: InboxRequestId.of(id) }),
    );
    const remove = vi.fn<(inboxRequest: InboxRequest) => Promise<void>>(
      async () => {},
    );
    const ofTask = vi.fn(async () => requests);

    await new DeleteTaskInboxRequests(
      partial<InboxRequestRepository>({
        ofTask,
        remove,
      }),
    ).on(deleted);

    expect(ofTask).toHaveBeenCalledWith(TASK);
    expect(remove.mock.calls.map(([each]) => each)).toEqual(requests);
  });
});

describe('a deleted task’s shared draft', () => {
  it('forgets what its editors kept', async () => {
    const forget = vi.fn<(taskId: TaskId) => Promise<void>>(async () => {});

    await new DeleteTaskDraft(
      partial<TaskDraftStatesPort>({
        forget,
      }),
    ).on(deleted);

    expect(forget).toHaveBeenCalledWith(TASK);
  });
});

describe('a deleted task’s proposals', () => {
  it('are removed with the set that holds them', async () => {
    const set = TaskProposalSet.start({
      taskId: TASK,
      workspaceId: WorkspaceId.of('ws_1'),
    });
    const remove = vi.fn<(removed: TaskProposalSet) => Promise<void>>(
      async () => {},
    );

    await new DeleteTaskProposals(
      partial<TaskProposalSetRepository>({ find: async () => set, remove }),
    ).on(deleted);

    expect(remove).toHaveBeenCalledWith(set);
  });

  it('leave nothing to remove when the task proposed nothing', async () => {
    const remove = vi.fn<(removed: TaskProposalSet) => Promise<void>>(
      async () => {},
    );

    await new DeleteTaskProposals(
      partial<TaskProposalSetRepository>({ find: async () => null, remove }),
    ).on(deleted);

    expect(remove).not.toHaveBeenCalled();
  });
});
