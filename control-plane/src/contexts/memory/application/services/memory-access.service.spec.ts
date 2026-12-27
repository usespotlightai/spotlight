import type { PeoplePort } from '@memory/application/ports/people.port';
import type {
  RememberedTask,
  WorkPort,
} from '@memory/application/ports/work.port';
import { MemoryAccess } from '@memory/application/services/memory-access.service';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');
const TASK = TaskId.of('task_1');
const WORKSPACE = WorkspaceId.of('ws_1');

// Everybody but a stranger reads the workspace, and one of them is on the team of the task.
const access = new MemoryAccess(
  partial<PeoplePort>({
    viewerOf: async (_teamId, by) =>
      by.value === 'stranger' ? null : { workspaceId: WORKSPACE, by },
    mayAct: async (teamId, by) => teamId.equals(TEAM) && by.value === 'member',
  }),
  partial<WorkPort>({
    task: async (id) =>
      id.equals(TASK)
        ? partial<RememberedTask>({ id, workspaceId: WORKSPACE, teamId: TEAM })
        : null,
  }),
);

const deciding = (by: string, team = TEAM, task = TASK) =>
  access.toDecide(team, task, UserId.of(by));

describe('who may decide on the memories proposed for a team', () => {
  it('is a member of the team, by whose name it is decided', async () => {
    expect(await deciding('member')).toMatchObject({
      task: { id: TASK },
      access: { by: { value: 'member' } },
    });
  });

  it('is not a person who only reads the workspace, who still sees them and is told who can', async () => {
    const reader = UserId.of('reader');

    expect(await access.ofTask(TEAM, TASK, reader)).not.toBeNull();
    await expect(deciding('reader')).rejects.toMatchObject({
      kind: 'not-allowed',
      message:
        'Only members of the team and workspace admins can decide on its memories.',
    });
  });

  it('tells a stranger that there is no such team', async () => {
    await expect(deciding('stranger')).rejects.toMatchObject({
      kind: 'not-found',
    });
  });

  it('finds no task through another team, or that does not exist', async () => {
    expect(await deciding('member', TeamId.of('team_2'))).toBeNull();
    expect(await deciding('member', TEAM, TaskId.of('task_2'))).toBeNull();
  });
});
