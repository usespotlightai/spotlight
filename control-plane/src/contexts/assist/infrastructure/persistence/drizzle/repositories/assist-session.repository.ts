import { AssistSession } from '@assist/domain/aggregates/assist-session.aggregate';
import { AssistSessionVersionConflictError } from '@assist/domain/exceptions/assist-session-version-conflict.error';
import { UNSETTLED_SESSION_STATUSES } from '@assist/domain/lifecycles/assist-session.lifecycle';
import type { AssistSessionRepository } from '@assist/domain/repositories/assist-session.repository';
import { AssistPurpose } from '@assist/domain/value-objects/assist-purpose.vo';
import { AssistSessionKey } from '@assist/domain/value-objects/assist-session-key.vo';
import { toSession } from '@assist/infrastructure/persistence/drizzle/mappers/assist-session.mapper';
import { assistSession } from '@assist/infrastructure/persistence/drizzle/schemas/assist-session.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, inArray, type SQL } from 'drizzle-orm';

const changeableColumnsOf = (session: AssistSession) => {
  const { progress, usage } = session;

  return {
    status: progress.kind,
    model:
      progress.kind === 'running' || progress.kind === 'submitted'
        ? progress.model
        : null,
    result: progress.kind === 'submitted' ? progress.result : null,
    failure: progress.kind === 'failed' ? progress.reason : null,
    usageRecorded: usage !== null,
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
    cost: usage?.cost?.amount ?? null,
    currency: usage?.cost?.currency ?? null,
    settledAt: session.settledAt,
    runEndedAt: session.runEndedAt,
  };
};

@Injectable()
export class DrizzleAssistSessionRepository implements AssistSessionRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  findOrdered(
    workspaceId: WorkspaceId,
    purpose: AssistPurpose,
    key: AssistSessionKey,
  ): Promise<AssistSession | null> {
    return this.first(
      and(
        eq(assistSession.workspaceId, workspaceId.value),
        eq(assistSession.purpose, purpose.value),
        eq(assistSession.key, key.value),
      ),
    );
  }

  findByRun(run: RunId): Promise<AssistSession | null> {
    return this.first(eq(assistSession.runId, run.value));
  }

  async unsettledOf(
    purposes: readonly AssistPurpose[],
  ): Promise<readonly AssistSession[]> {
    if (purposes.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select()
      .from(assistSession)
      .where(
        and(
          inArray(
            assistSession.purpose,
            purposes.map((each) => each.value),
          ),
          inArray(assistSession.status, [...UNSETTLED_SESSION_STATUSES]),
        ),
      );

    return rows.map(toSession);
  }

  add(added: AssistSession): Promise<boolean> {
    return this.context.inTransaction(async () => {
      const written = await this.context.db
        .insert(assistSession)
        .values({
          id: added.id.value,
          workspaceId: added.workspaceId.value,
          purpose: added.purpose.value,
          key: added.key.value,
          basedOnRunId: added.basedOn.value,
          runId: added.run.value,
          resultSchema: added.resultSchema,
          orderedAt: added.orderedAt,
          version: added.version,
          ...changeableColumnsOf(added),
        })
        .onConflictDoNothing({
          target: [
            assistSession.workspaceId,
            assistSession.purpose,
            assistSession.key,
          ],
        })
        .returning({ id: assistSession.id });

      if (written.length === 0) {
        return false;
      }

      await this.events.dispatch(added.pullEvents());
      return true;
    });
  }

  save(saved: AssistSession): Promise<void> {
    return this.context.inTransaction(async () => {
      const written = await this.context.db
        .update(assistSession)
        .set({ ...changeableColumnsOf(saved), version: saved.version + 1 })
        .where(
          and(
            eq(assistSession.id, saved.id.value),
            eq(assistSession.version, saved.version),
          ),
        )
        .returning({ id: assistSession.id });

      if (written.length === 0) {
        throw new AssistSessionVersionConflictError();
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  async ofWorkspace(
    workspaceId: WorkspaceId,
  ): Promise<readonly AssistSession[]> {
    const rows = await this.context.db
      .select()
      .from(assistSession)
      .where(eq(assistSession.workspaceId, workspaceId.value));

    return rows.map(toSession);
  }

  async remove(removed: AssistSession): Promise<void> {
    const written = await this.context.db
      .delete(assistSession)
      .where(
        and(
          eq(assistSession.id, removed.id.value),
          eq(assistSession.version, removed.version),
        ),
      )
      .returning({ id: assistSession.id });

    if (written.length === 0) {
      throw new AssistSessionVersionConflictError();
    }
  }

  private async first(where: SQL | undefined): Promise<AssistSession | null> {
    const row = firstOf(
      await this.context.db.select().from(assistSession).where(where).limit(1),
    );

    return row ? toSession(row) : null;
  }
}
