import type { SandboxRetirementPort } from '@runners/application/ports/sandbox-retirement.port';
import { SandboxRetirement } from '@runners/application/services/sandbox-retirement.service';
import type { SandboxServers } from '@runners/application/services/sandbox-servers.service';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

describe('SandboxRetirement', () => {
  it('keeps the sandbox of work that goes on open, and forgets none of its servers', async () => {
    const sandboxes = { keepOpen: vi.fn(async () => {}) };
    const servers = { forgetKept: vi.fn(async () => {}) };

    await new SandboxRetirement(
      partial<SandboxRetirementPort>(sandboxes),
      partial<SandboxServers>(servers),
    ).keepOpen('ws_1', 'work/task-task_1');

    expect(sandboxes.keepOpen).toHaveBeenCalledWith('ws_1', 'work/task-task_1');
    expect(servers.forgetKept).not.toHaveBeenCalled();
  });

  it('forgets the kept servers once the work of a sandbox ends or its sandbox is replaced', async () => {
    const sandboxes = {
      retire: vi.fn(async () => {}),
      replace: vi.fn(async () => {}),
    };
    const servers = { forgetKept: vi.fn(async () => {}) };
    const retirement = new SandboxRetirement(
      partial<SandboxRetirementPort>(sandboxes),
      partial<SandboxServers>(servers),
    );

    await retirement.retire('ws_1', 'work/task-task_1');
    await retirement.replace('ws_1', 'work/task-task_2');

    expect(sandboxes.retire).toHaveBeenCalledWith('ws_1', 'work/task-task_1');
    expect(servers.forgetKept.mock.calls).toEqual([
      ['ws_1', 'work/task-task_1'],
      ['ws_1', 'work/task-task_2'],
    ]);
    expect(sandboxes.replace).toHaveBeenCalledWith('ws_1', 'work/task-task_2');
  });
});
