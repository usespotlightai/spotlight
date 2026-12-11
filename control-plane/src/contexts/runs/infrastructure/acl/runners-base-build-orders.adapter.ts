import type { BaseBuildsPort } from '@runners/application/ports/base-builds.port';
import type {
  BaseBuildHostReport,
  BaseBuildOrdersPort,
  BaseBuildRecord,
  BaseBuildRequester,
} from '@runs/application/ports/base-build-orders.port';
import type { BaseOrder } from '@runs/domain/value-objects/base-order.vo';
import { warmSandboxOrderOf } from '@runs/infrastructure/acl/warm-sandbox-order';

export class RunnersBaseBuildOrders implements BaseBuildOrdersPort {
  constructor(private readonly builds: BaseBuildsPort) {}

  order(
    order: BaseOrder,
    requester: BaseBuildRequester,
    at: Date,
  ): Promise<BaseBuildRecord> {
    return this.builds.request(
      {
        warm: warmSandboxOrderOf(order.line, order.fingerprint),
        requester,
        repositories: order.line.checkouts.map((each) => each.repository.value),
        store: order.store.value,
        name: order.name.value,
        from: order.from?.value ?? null,
      },
      at,
    );
  }

  find(
    id: string,
    requester: BaseBuildRequester,
    at: Date,
  ): Promise<BaseBuildRecord | null> {
    return this.builds.find(id, requester, at);
  }

  report(
    id: string,
    requester: BaseBuildRequester,
    report: BaseBuildHostReport,
    at: Date,
  ): Promise<BaseBuildRecord | null> {
    return this.builds.report(
      id,
      requester,
      report.hostId,
      {
        outcome: report.outcome,
        error: report.error,
        timings: report.timings,
      },
      at,
    );
  }
}
