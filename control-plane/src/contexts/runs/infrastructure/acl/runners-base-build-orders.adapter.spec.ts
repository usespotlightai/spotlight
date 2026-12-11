import type { BaseBuildsPort } from '@runners/application/ports/base-builds.port';
import { BaseOrder } from '@runs/domain/value-objects/base-order.vo';
import { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import { warmLineOf } from '@runs/domain/value-objects/warm-line.fake-spec';
import { RunnersBaseBuildOrders } from '@runs/infrastructure/acl/runners-base-build-orders.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { TeamAddress } from '@shared-kernel/domain/value-objects/team-address.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-09T10:00:00.000Z');

const STORE = WorkingCopyStoreName.of('s3://team-a');

const BUILD = {
  id: 'sandbox_b',
  name: 'base-v1',
  from: null,
  state: 'building' as const,
  error: null,
  timings: { open: null, warm: null, snapshot: null, close: null },
};

describe('RunnersBaseBuildOrders', () => {
  it('orders a warm sandbox of the order’s line that builds the base in the store', async () => {
    const request = vi.fn(async () => BUILD);
    const orders = new RunnersBaseBuildOrders(
      partial<BaseBuildsPort>({ request }),
    );
    const line = warmLineOf({
      placement: RunnerPlacement.of(['gpu']).keeping(
        WorkingCopyRequirement.in(STORE),
      ),
    });
    const order = BaseOrder.of({
      address: TeamAddress.parse('acme/delivery'),
      line,
      kept: STORE,
      name: 'base-v1',
      from: 'base-v0',
    });

    await expect(
      orders.order(order, { kind: 'pool', id: 'pool_1' }, NOW),
    ).resolves.toEqual(BUILD);
    expect(request).toHaveBeenCalledWith(
      {
        warm: {
          workspaceId: line.workspaceId.value,
          lineId: line.id.value,
          placement: {
            labelGroups: [['gpu']],
            image: null,
            workingCopies: { kind: 'store', store: 's3://team-a' },
          },
          checkouts: [{ path: 'widgets', setup: 'npm ci' }],
          fingerprint: WarmFingerprint.ofSetup(line).value,
        },
        requester: { kind: 'pool', id: 'pool_1' },
        repositories: ['acme/widgets'],
        store: 's3://team-a',
        name: 'base-v1',
        from: 'base-v0',
      },
      NOW,
    );
  });

  it('passes the reporting host with the report', async () => {
    const report = vi.fn(async () => BUILD);
    const orders = new RunnersBaseBuildOrders(
      partial<BaseBuildsPort>({ report }),
    );
    const timings = { open: 1, warm: 2, snapshot: 3, close: 4 };

    await orders.report(
      'sandbox_b',
      { kind: 'trust', id: 'trust_1' },
      { hostId: 'host_1', outcome: 'built', error: null, timings },
      NOW,
    );

    expect(report).toHaveBeenCalledWith(
      'sandbox_b',
      { kind: 'trust', id: 'trust_1' },
      'host_1',
      { outcome: 'built', error: null, timings },
      NOW,
    );
  });
});
