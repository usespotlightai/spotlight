import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { SandboxPlacementsPort } from '@runners/application/ports/sandbox-placements.port';
import { LIVE_SANDBOX_STATES } from '@runners/domain/lifecycles/sandbox.lifecycle';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { isIdleSandbox } from '@runners/infrastructure/persistence/drizzle/idle-sandboxes';
import {
  runnerHost,
  sandbox,
} from '@runners/infrastructure/persistence/drizzle/schemas/runner.schema';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, gt, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleSandboxPlacements implements SandboxPlacementsPort {
  constructor(private readonly context: DrizzleContext) {}

  async idleInPool(poolId: PoolId): Promise<readonly SandboxId[]> {
    const rows = await this.context.db
      .select({ id: sandbox.id })
      .from(sandbox)
      .where(and(eq(sandbox.poolId, poolId.value), isIdleSandbox()));

    return rows.map((row) => SandboxId.of(row.id));
  }

  async unreportedStartedBefore(cutoff: Date): Promise<readonly SandboxId[]> {
    const rows = await this.context.db
      .select({ id: sandbox.id })
      .from(sandbox)
      .innerJoin(runnerHost, eq(runnerHost.id, sandbox.hostId))
      .where(
        and(
          inArray(sandbox.state, [...LIVE_SANDBOX_STATES]),
          lte(sandbox.startedAt, cutoff),
          sql`not ${runnerHost.sandboxes} @> jsonb_build_array(${sandbox.id})`,
        ),
      );

    return rows.map((row) => SandboxId.of(row.id));
  }

  async liveOnHostsMissedOrSilentSince(
    cutoff: Date,
  ): Promise<readonly SandboxId[]> {
    const rows = await this.context.db
      .select({ id: sandbox.id })
      .from(sandbox)
      .leftJoin(
        runnerHost,
        and(
          eq(runnerHost.id, sandbox.hostId),
          eq(runnerHost.workspaceId, sandbox.workspaceId),
        ),
      )
      .where(
        and(
          inArray(sandbox.state, [...LIVE_SANDBOX_STATES]),
          isNotNull(sandbox.hostId),
          or(
            sql`${runnerHost.id} is null`,
            isNotNull(sandbox.hostMissedSince),
            lte(runnerHost.lastHeartbeatAt, cutoff),
          ),
        ),
      );

    return rows.map((row) => SandboxId.of(row.id));
  }

  async liveKeysOnHostsHeardAfter(
    workspaceId: WorkspaceId,
    cutoff: Date,
  ): Promise<readonly SandboxKey[]> {
    const rows = await this.context.db
      .selectDistinct({ key: sandbox.key })
      .from(sandbox)
      .innerJoin(
        runnerHost,
        and(
          eq(runnerHost.id, sandbox.hostId),
          eq(runnerHost.workspaceId, sandbox.workspaceId),
        ),
      )
      .where(
        and(
          eq(sandbox.workspaceId, workspaceId.value),
          inArray(sandbox.state, [...LIVE_SANDBOX_STATES]),
          isNotNull(sandbox.key),
          gt(runnerHost.lastHeartbeatAt, cutoff),
        ),
      );

    return rows.flatMap((row) =>
      nonEmpty(row.key) ? [SandboxKey.of(row.key)] : [],
    );
  }
}
