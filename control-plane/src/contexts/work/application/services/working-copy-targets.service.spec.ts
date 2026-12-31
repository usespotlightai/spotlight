import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { workAccessSeeing } from '@work/application/services/work-access.fake-spec';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { WorkingCopyTargets } from '@work/application/services/working-copy-targets.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { describe, expect, it } from 'vitest';

const HERE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const ADA = UserId.of('user_ada');
const BEA = UserId.of('user_bea');
const TASK = WorkRequesters.taskWorkingCopyKey(
  TaskId.of('7b1f4d52-6a8e-4c1d-9a53-1f0b7c2d3e4f'),
);
const CHAT = WorkRequesters.chatWorkingCopyKey(
  ChatId.of('2c9d8e71-5b3a-4f60-8d12-6e7f8a9b0c1d'),
);

const targetsWhere = ({
  sees = true,
  acts = true,
  teamOf = async (): Promise<TeamId | null> => TEAM,
} = {}): WorkingCopyTargets =>
  new WorkingCopyTargets(
    { workspaceOf: async () => HERE, teamOf },
    partial<ChatRepository>({
      find: async () =>
        partial<Chat>({
          startedBy: ADA,
          scope: ChatScope.private(AgentId.of('agent_juno')),
          teamId: TEAM,
          workspaceId: HERE,
        }),
    }),
    workAccessSeeing(() => sees, { onTeam: () => acts }),
  );

describe('WorkingCopyTargets', () => {
  it.each([
    ['somebody who acts on the team', {}, true],
    ['somebody who only sees the team', { acts: false }, false],
    ['somebody who does not see the team', { sees: false }, false],
    ['a task that is gone', { teamOf: async () => null }, false],
  ])('answers for the working copy of a task: %s', async (_who, over, may) => {
    expect(await targetsWhere(over).mayOpen(ADA, HERE, TASK)).toBe(may);
  });

  it('opens the working copy of a chat only to the person who started it', async () => {
    const targets = targetsWhere();

    expect(await targets.mayOpen(ADA, HERE, CHAT)).toBe(true);
    expect(await targets.mayOpen(BEA, HERE, CHAT)).toBe(false);
  });

  it('opens no working copy of another workspace, and none it does not know', async () => {
    const targets = targetsWhere();

    expect(await targets.mayOpen(ADA, WorkspaceId.of('ws_2'), TASK)).toBe(
      false,
    );
    expect(await targets.mayOpen(ADA, HERE, 'replay-1')).toBe(false);
  });

  it('does not take a failure for a no', async () => {
    const targets = targetsWhere({
      teamOf: async () => {
        throw new Error('the database is gone');
      },
    });

    await expect(targets.mayOpen(ADA, HERE, TASK)).rejects.toThrow(
      'the database is gone',
    );
  });
});
