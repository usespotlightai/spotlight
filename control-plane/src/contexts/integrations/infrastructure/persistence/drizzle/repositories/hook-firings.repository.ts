import {
  type FinishedFiring,
  type FiringVersion,
  HookFiring,
  type HookFiringProgress,
} from '@integrations/domain/aggregates/hook-firing.aggregate';
import { HookFiringVersionConflictError } from '@integrations/domain/exceptions/hook-firing-version-conflict.error';
import type {
  HookFiringPlace,
  HookFiringRepository,
} from '@integrations/domain/repositories/hook-firing.repository';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import type { HookStepOutcome } from '@integrations/domain/value-objects/hook-step-outcome.vo';
import { recordOfEvent } from '@integrations/infrastructure/hooks/hook-event-record';
import { toFiring } from '@integrations/infrastructure/persistence/drizzle/mappers/hook-firing.mapper';
import { hookFiring } from '@integrations/infrastructure/persistence/drizzle/schemas/hook.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { notInList } from '@platform/persistence/drizzle/in-list';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, inArray, lt, lte, or } from 'drizzle-orm';

type StoredStep = Readonly<Record<string, unknown>>;

const storedStep = (step: HookStepOutcome): StoredStep =>
  step.status === 'waiting'
    ? { ...step, name: step.name.value, until: step.until.toISOString() }
    : { ...step, name: step.name.value };

const progressColumns = (progress: HookFiringProgress) => {
  if (progress.kind === 'pending') {
    return {
      state: progress.kind,
      dueAt: progress.dueAt,
      claimedAt: null,
      handledAt: null,
    };
  }

  if (progress.kind === 'working') {
    return {
      state: progress.kind,
      claimedAt: progress.claimedAt,
      handledAt: null,
    };
  }

  return {
    state: progress.kind,
    handledAt: progress.at,
    skipped: progress.kind === 'skipped' ? progress.because : null,
  };
};

const columnsOf = (firing: HookFiring) => ({
  event: { ...recordOfEvent(firing.event) },
  matched: firing.matched,
  steps: firing.steps.map(storedStep),
  attempts: firing.attempts,
  failure: firing.failure?.code ?? null,
  failed: firing.failure?.reason ?? null,
  ...progressColumns(firing.progress),
});

@Injectable()
export class DrizzleHookFirings implements HookFiringRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(firing: HookFiring): Promise<boolean> {
    const { progress } = firing;

    if (progress.kind !== 'pending') {
      throw new InconsistentStateError(
        'hook firing',
        `is added while ${progress.kind} (${firing.id.value})`,
      );
    }

    return this.context.inTransaction(async () => {
      const written = await this.context.db
        .insert(hookFiring)
        .values({
          id: firing.id.value,
          hookId: firing.hookId.value,
          workspaceId: firing.workspaceId.value,
          teamId: firing.teamId.value,
          taskId: firing.taskId.value,
          runId: firing.run?.runId.value ?? null,
          runAttempt: firing.run?.attempt ?? null,
          stationKey: firing.stationKey.value,
          on: firing.on,
          occurrence: firing.occurrence.value,
          cause: { ...firing.cause.stored },
          link: { ...firing.link },
          firedAt: firing.firedAt,
          ...columnsOf(firing),
          dueAt: progress.dueAt,
        })
        .onConflictDoNothing()
        .returning({ id: hookFiring.id });

      if (written.length > 0) {
        await this.events.dispatch(firing.pullEvents());
      }

      return written.length > 0;
    });
  }

  async withId(id: HookFiringId): Promise<HookFiring | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(hookFiring)
        .where(eq(hookFiring.id, id.value))
        .limit(1),
    );

    return row ? toFiring(row) : null;
  }

  async claimCandidates(
    now: Date,
    max: number,
    except: readonly HookFiringId[],
  ): Promise<readonly HookFiringPlace[]> {
    const rows = await this.context.db
      .select({ id: hookFiring.id, workspaceId: hookFiring.workspaceId })
      .from(hookFiring)
      .where(
        and(
          lte(hookFiring.dueAt, now),
          notInList(
            hookFiring.id,
            except.map((each) => each.value),
          ),
          or(
            eq(hookFiring.state, 'pending'),
            and(
              eq(hookFiring.state, 'working'),
              lt(hookFiring.claimedAt, HookFiring.leaseExpiredBefore(now)),
            ),
          ),
        ),
      )
      .orderBy(asc(hookFiring.dueAt), asc(hookFiring.firedAt))
      .limit(max);

    return rows.map((each) => ({
      id: HookFiringId.of(each.id),
      workspaceId: WorkspaceId.of(each.workspaceId),
    }));
  }

  async save(firing: HookFiring): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .update(hookFiring)
        .set({ ...columnsOf(firing), version: firing.version + 1 })
        .where(this.at(firing))
        .returning({ id: hookFiring.id });

      if (written.length === 0) {
        throw new HookFiringVersionConflictError(firing.id.value);
      }

      await this.events.dispatch(firing.pullEvents());
    });
  }

  async finishedBefore(
    at: Date,
    max: number,
  ): Promise<readonly FinishedFiring[]> {
    const rows = await this.context.db
      .select({
        id: hookFiring.id,
        version: hookFiring.version,
        finishedAt: hookFiring.handledAt,
      })
      .from(hookFiring)
      .where(
        and(
          inArray(hookFiring.state, [
            'done',
            'failed',
            'superseded',
            'skipped',
          ]),
          lt(hookFiring.handledAt, at),
        ),
      )
      .limit(max);

    return rows.flatMap(({ id, version, finishedAt }) =>
      finishedAt ? [{ id: HookFiringId.of(id), version, finishedAt }] : [],
    );
  }

  async remove(firing: FiringVersion): Promise<void> {
    const removed = await this.context.db
      .delete(hookFiring)
      .where(this.at(firing))
      .returning({ id: hookFiring.id });

    if (removed.length === 0) {
      throw new HookFiringVersionConflictError(firing.id.value);
    }
  }

  private at({ id, version }: FiringVersion) {
    return and(eq(hookFiring.id, id.value), eq(hookFiring.version, version));
  }
}
