import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { RetryHeldHarnessesHandler } from '@runs/application/commands/handlers/retry-held-harnesses.handler';
import { RetryHeldHarnessesCommand } from '@runs/application/commands/harness-hold.commands';
import type { HarnessHolds } from '@runs/application/services/harness-holds.service';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-11T09:00:00.000Z');

const handlerFor = (member: boolean) => {
  const retriedIn = vi.fn(async () => {});
  const handler = new RetryHeldHarnessesHandler(
    partial<WorkspaceAccessPort>({
      inWorkspace: async () =>
        member
          ? {
              workspaceId: WorkspaceId.of('ws_1'),
              slug: 'acme',
              viewer: UserId.of('user_1'),
              isAdmin: false,
            }
          : null,
    }),
    partial<HarnessHolds>({ retriedIn }),
    { now: () => NOW, sleep: async () => {} },
  );

  return { handler, retriedIn };
};

describe('RetryHeldHarnessesHandler (R11-P3-14, R11-P3-91)', () => {
  it('lets the held harness it names try again now', async () => {
    const { handler, retriedIn } = handlerFor(true);

    expect(
      await handler.execute(
        new RetryHeldHarnessesCommand('acme', 'user_1', 'claude-code'),
      ),
    ).toBe(true);
    expect(retriedIn).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
      HarnessId.of('claude-code'),
      NOW,
    );
  });

  it('retries nothing for a caller who is no member of the workspace', async () => {
    const { handler, retriedIn } = handlerFor(false);

    expect(
      await handler.execute(
        new RetryHeldHarnessesCommand('acme', 'user_1', 'claude-code'),
      ),
    ).toBe(false);
    expect(retriedIn).not.toHaveBeenCalled();
  });
});
