import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { UsageLimitDto } from '@runs/application/dto/usage-limit.dto';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import type { UsageLimitHoldsPort } from '@runs/application/ports/usage-limit-holds.port';
import type { ListUsageLimitsQuery } from '@runs/application/queries/usage-limits.query';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ListUsageLimitsHandler implements QueryHandlerPort<
  ListUsageLimitsQuery,
  UsageLimitDto[] | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly holds: UsageLimitHoldsPort,
    private readonly launch: HarnessLaunchPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(query: ListUsageLimitsQuery): Promise<UsageLimitDto[] | null> {
    try {
      const membership = await this.access.inWorkspace(
        query.slug,
        UserId.of(query.viewerId),
      );

      if (!membership) {
        return null;
      }

      const names = new Map(
        this.launch.catalogue().map((each) => [each.id, each.name]),
      );
      const holds = await this.holds.activeIn(
        membership.workspaceId,
        this.clock.now(),
      );

      return holds.map((each) => ({
        harness: each.harness.value,
        harnessName: names.get(each.harness.value) ?? each.harness.value,
        message: each.limit.message,
        resetsAt: each.limit.resetsAt.toISOString(),
        resetKnown: each.limit.resetKnown,
        since: each.since.toISOString(),
      }));
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
