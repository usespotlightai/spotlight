import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Runner } from '@runners/domain/aggregates/runner.aggregate';
import { RunnerVersionConflictError } from '@runners/domain/exceptions/runner-version-conflict.error';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import type { RunnerWork } from '@runners/domain/value-objects/runner-work.vo';
import { silentSince } from '@runners/infrastructure/persistence/drizzle/last-heard';
import { toRunner } from '@runners/infrastructure/persistence/drizzle/mappers/runner.mapper';
import { runner } from '@runners/infrastructure/persistence/drizzle/schemas/runner.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, gt, isNotNull, isNull, or } from 'drizzle-orm';

const columnsOf = (runner: Runner) => ({
  harnesses: runner.installed.map((each) => each.id.value),
  supportedModels: Object.fromEntries(
    runner.installed.map((each) => [
      each.id.value,
      each.models.map((model) => model.value),
    ]),
  ),
  harnessVersions: Object.fromEntries(
    runner.installed.flatMap((each) =>
      each.version ? [[each.id.value, each.version.value]] : [],
    ),
  ),
  workKind: runner.work?.kind ?? null,
  workId: runner.work?.id ?? null,
  claimedAt: runner.claimedAt,
  lastHeartbeatAt: runner.lastHeartbeatAt,
  egressRefusedAt: runner.egressRefusedAt,
  endedAt: runner.endedAt,
});

const mayBeAlive = (now: Date) =>
  and(
    isNull(runner.endedAt),
    or(
      and(
        isNotNull(runner.workId),
        gt(runner.lastHeartbeatAt, Runner.heartbeatTimedOutBefore(now)),
      ),
      and(isNull(runner.workId), gt(runner.claimBy, now)),
    ),
  );

@Injectable()
export class DrizzleRunnerRepository implements RunnerRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(added: Runner): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.context.db.insert(runner).values({
        id: added.id.value,
        workspaceId: added.workspaceId.value,
        poolId: added.source.poolId?.value ?? null,
        trustId: added.source.trustId?.value ?? null,
        platform: added.isPlatform,
        hostId: added.hostId?.value ?? null,
        entersSandboxId: added.enters?.value ?? null,
        labels: [...added.labels.values],
        tokenHash: added.tokenHash.value,
        egressTokenHash: added.egressTokenHash?.value ?? null,
        proxyCredentialHash: added.proxyCredentialHash?.value ?? null,
        image: added.running?.image.value ?? null,
        isDefault: added.running?.isDefault ?? false,
        claimBy: added.claimBy,
        startedAt: added.startedAt,
        ...columnsOf(added),
        version: added.version,
      });

      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: Runner): Promise<void> {
    if (!saved.hasEvents) {
      await this.stored(saved);
      return;
    }

    await this.context.inTransaction(async () => {
      await this.stored(saved);
      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async stored(saved: Runner): Promise<void> {
    const matching = and(
      eq(runner.id, saved.id.value),
      eq(runner.version, saved.version),
    );
    const written = saved.isDiscarded
      ? await this.context.db
          .delete(runner)
          .where(matching)
          .returning({ id: runner.id })
      : await this.context.db
          .update(runner)
          .set({ ...columnsOf(saved), version: saved.version + 1 })
          .where(matching)
          .returning({ id: runner.id });

    if (written.length === 0) {
      throw new RunnerVersionConflictError(saved.id.value);
    }
  }

  async find(id: RunnerId): Promise<Runner | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(runner)
        .where(eq(runner.id, id.value))
        .limit(1),
    );

    return found ? toRunner(found) : null;
  }

  async findByTokenHash(hash: TokenHash): Promise<Runner | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(runner)
        .where(eq(runner.tokenHash, hash.value))
        .limit(1),
    );

    return found ? toRunner(found) : null;
  }

  async findByEgressTokenHash(hash: TokenHash): Promise<Runner | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(runner)
        .where(eq(runner.egressTokenHash, hash.value))
        .limit(1),
    );

    return found ? toRunner(found) : null;
  }

  async findByProxyCredentialHash(hash: TokenHash): Promise<Runner | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(runner)
        .where(eq(runner.proxyCredentialHash, hash.value))
        .limit(1),
    );

    return found ? toRunner(found) : null;
  }

  async aliveIn(poolId: PoolId, now: Date): Promise<readonly Runner[]> {
    const rows = await this.context.db
      .select()
      .from(runner)
      .where(and(eq(runner.poolId, poolId.value), mayBeAlive(now)));

    return rows.map(toRunner).filter((each) => each.isAlive(now));
  }

  async aliveInWorkspace(
    workspaceId: WorkspaceId,
    now: Date,
  ): Promise<readonly Runner[]> {
    const rows = await this.context.db
      .select()
      .from(runner)
      .where(and(eq(runner.workspaceId, workspaceId.value), mayBeAlive(now)));

    return rows.map(toRunner).filter((each) => each.isAlive(now));
  }

  async silentIds(
    cutoff: Date,
    after: RunnerId | null,
    max: number,
  ): Promise<readonly RunnerId[]> {
    const rows = await this.context.db
      .select({ id: runner.id })
      .from(runner)
      .where(
        and(
          isNull(runner.endedAt),
          silentSince(cutoff),
          after === null ? undefined : gt(runner.id, after.value),
        ),
      )
      .orderBy(runner.id)
      .limit(max);

    return rows.map((each) => RunnerId.of(each.id));
  }

  async findByWork(work: RunnerWork): Promise<readonly Runner[]> {
    const rows = await this.context.db
      .select()
      .from(runner)
      .where(
        and(
          eq(runner.workKind, work.kind),
          eq(runner.workId, work.id),
          isNull(runner.endedAt),
        ),
      );

    return rows.map(toRunner);
  }
}
