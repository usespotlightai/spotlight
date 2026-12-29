import type { WorkingCopyAccessPort } from '@runners/application/ports/working-copy-access.port';
import { SandboxVisitors } from '@runners/application/services/sandbox-visitors.service';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const visitorsOf = (key: SandboxKey | null | 'no sandbox') => {
  const mayOpen = vi.fn<WorkingCopyAccessPort['mayOpen']>(async () => true);

  return {
    mayOpen,
    visitors: new SandboxVisitors(
      partial<SandboxRepository>({
        find: async () =>
          key === 'no sandbox'
            ? null
            : partial<Sandbox>({ workspaceId: WORKSPACE, key }),
      }),
      { mayOpen },
    ),
  };
};

describe('SandboxVisitors', () => {
  it('leaves the answer to the owner of the working copy in the sandbox', async () => {
    const { visitors, mayOpen } = visitorsOf(SandboxKey.of('work-task-1'));

    expect(await visitors.mayOpen('user_ada', 'sandbox_1')).toBe(true);
    expect(
      mayOpen.mock.calls.map(([person, workspace, key]) => [
        person.value,
        workspace.value,
        key,
      ]),
    ).toEqual([['user_ada', 'ws_1', 'work-task-1']]);
  });

  it.each([
    ['that holds no working copy', null],
    ['that is gone', 'no sandbox' as const],
  ])('opens no sandbox %s', async (_which, key) => {
    const { visitors, mayOpen } = visitorsOf(key);

    expect(await visitors.mayOpen('user_ada', 'sandbox_1')).toBe(false);
    expect(mayOpen).not.toHaveBeenCalled();
  });
});
