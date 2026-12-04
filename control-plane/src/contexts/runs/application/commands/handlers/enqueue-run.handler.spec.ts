import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import { EnqueueRunHandler } from '@runs/application/commands/handlers/enqueue-run.handler';
import { EnqueueRunCommand } from '@runs/application/commands/runner.commands';
import type { RunOrderContract } from '@runs/application/contracts/run-order.contract';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const SPEC = {
  briefing: 'Tidy the queue.',
  handover: { options: [], noteLimit: 0 },
};

let orders: RunOrderContract[] = [];

const handler = () =>
  new EnqueueRunHandler(
    partial<RunsPort>({
      enqueue: (order) => {
        orders.push(order);

        return Promise.resolve({ outcome: 'enqueued' });
      },
    }),
    partial<IdGeneratorPort>({ generate: () => 'run_1' }),
    partial<HarnessLaunchPort>({
      commandFor: () => ({ executable: 'claude', args: [] }),
    }),
    partial<WorkspaceAccessPort>({
      inWorkspace: (slug, viewer) =>
        Promise.resolve({
          workspaceId: WORKSPACE,
          slug,
          viewer,
          isAdmin: true,
        }),
    }),
    partial<WorkingCopyStoresPort>({
      ofWorkspace: (workspaceId) =>
        Promise.resolve(
          workspaceId.equals(WORKSPACE)
            ? WorkingCopyRequirement.in(WorkingCopyStoreName.of('pando-eu'))
            : WorkingCopyRequirement.spotlight(),
        ),
    }),
  );

const enqueued = async (
  spec: object,
): Promise<RunOrderContract | undefined> => {
  await handler().execute(
    new EnqueueRunCommand('acme', UserId.of('user_1').value, 'claude-code', {
      ...SPEC,
      ...spec,
    }),
  );

  return orders[orders.length - 1];
};

describe('EnqueueRunHandler', () => {
  beforeEach(() => {
    orders = [];
  });

  it('keeps the working copy of a run with a resume key in the workspace’s store, and follows it while queued', async () => {
    const order = await enqueued({ resume: { key: 'nightly' } });

    expect(order?.placement.workingCopies).toEqual({
      kind: 'store',
      store: 'pando-eu',
    });
    expect(order?.placement.storeFollows).toBe('workspace');
  });

  it('sends a run that keeps no working copy to any runner, whatever store the workspace names', async () => {
    const order = await enqueued({});

    expect(order?.placement.workingCopies).toEqual({ kind: 'any' });
    expect(order?.placement.storeFollows).toBeNull();
  });
});
