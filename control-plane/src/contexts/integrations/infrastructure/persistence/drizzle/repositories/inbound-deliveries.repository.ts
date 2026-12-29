import {
  type DeliveryKey,
  type DeliveryVersion,
  type FinishedDelivery,
  InboundDelivery,
  type InboundDeliveryProgress,
} from '@integrations/domain/aggregates/inbound-delivery.aggregate';
import { InboundDeliveryTooDeepError } from '@integrations/domain/exceptions/inbound-delivery-too-deep.error';
import { InboundDeliveryTooLargeError } from '@integrations/domain/exceptions/inbound-delivery-too-large.error';
import { InboundDeliveryVersionConflictError } from '@integrations/domain/exceptions/inbound-delivery-version-conflict.error';
import type { InboundDeliveryRepository } from '@integrations/domain/repositories/inbound-delivery.repository';
import { InboundDeliveryId } from '@integrations/domain/value-objects/inbound-delivery-id.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { toDelivery } from '@integrations/infrastructure/persistence/drizzle/mappers/inbound-delivery.mapper';
import { inboundDelivery } from '@integrations/infrastructure/persistence/drizzle/schemas/delivery.schema';
import { Injectable } from '@nestjs/common';
import { isDeeperThan, MOST_RECEIVED_LEVELS } from '@platform/json/json-depth';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { notInList } from '@platform/persistence/drizzle/in-list';
import { MOST_RECEIVED_BYTES } from '@platform/persistence/received-json';
import { storableJson } from '@platform/persistence/storable';
import { firstOf } from '@shared-kernel/domain/item-at';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
} from 'drizzle-orm';

const progressColumns = (progress: InboundDeliveryProgress) => {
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

  return { state: progress.kind, handledAt: progress.at };
};

const columnsOf = (delivery: InboundDelivery) => ({
  attempts: delivery.attempts,
  failed: delivery.failure,
  ...progressColumns(delivery.progress),
});

const KEY = {
  integration: inboundDelivery.integration,
  teamId: inboundDelivery.teamId,
  id: inboundDelivery.id,
};

const toKey = ({
  integration,
  teamId,
  id,
}: Pick<
  typeof inboundDelivery.$inferSelect,
  'integration' | 'teamId' | 'id'
>): DeliveryKey => ({
  integration: IntegrationKey.rehydrate(integration),
  teamId: teamId === null ? null : TeamId.of(teamId),
  id: InboundDeliveryId.rehydrate(id),
});

@Injectable()
export class DrizzleInboundDeliveries implements InboundDeliveryRepository {
  constructor(private readonly context: DrizzleContext) {}

  async add(delivery: InboundDelivery): Promise<boolean> {
    if (isDeeperThan(delivery.body, MOST_RECEIVED_LEVELS)) {
      throw new InboundDeliveryTooDeepError(MOST_RECEIVED_LEVELS);
    }

    const body = storableJson(delivery.body ?? {});

    if (Buffer.byteLength(body) > MOST_RECEIVED_BYTES) {
      throw new InboundDeliveryTooLargeError(
        delivery.id.value,
        MOST_RECEIVED_BYTES,
      );
    }

    const written = await this.context.db
      .insert(inboundDelivery)
      .values({
        integration: delivery.integration.value,
        workspaceId: delivery.to?.workspaceId.value ?? null,
        teamId: delivery.to?.teamId.value ?? null,
        teamKey: delivery.to?.teamKey ?? null,
        id: delivery.id.value,
        headers: delivery.headers,
        body: sql`${body}::json`,
        causeFiringId: delivery.causeFiringId?.value ?? null,
        receivedAt: delivery.receivedAt,
        dueAt: delivery.receivedAt,
        ...columnsOf(delivery),
      })
      .onConflictDoNothing()
      .returning({ id: inboundDelivery.id });

    return written.length > 0;
  }

  async receivedAmong(
    integration: IntegrationKey,
    ids: readonly string[],
  ): Promise<ReadonlySet<string>> {
    if (ids.length === 0) {
      return new Set();
    }

    const rows = await this.context.db
      .select({ id: inboundDelivery.id })
      .from(inboundDelivery)
      .where(
        and(
          eq(inboundDelivery.integration, integration.value),
          inArray(inboundDelivery.id, [...ids]),
        ),
      );

    return new Set(rows.map((each) => each.id));
  }

  async claimCandidates(
    now: Date,
    max: number,
    except: readonly DeliveryKey[],
  ): Promise<readonly DeliveryKey[]> {
    const rows = await this.context.db
      .select(KEY)
      .from(inboundDelivery)
      .where(
        and(
          lte(inboundDelivery.dueAt, now),
          notInList(
            sql`${inboundDelivery.integration} || ' ' || coalesce(${inboundDelivery.teamId}, '') || ' ' || ${inboundDelivery.id}`,
            except.map(
              (each) =>
                `${each.integration.value} ${each.teamId?.value ?? ''} ${each.id.value}`,
            ),
          ),
          or(
            eq(inboundDelivery.state, 'pending'),
            and(
              eq(inboundDelivery.state, 'working'),
              lt(
                inboundDelivery.claimedAt,
                InboundDelivery.leaseExpiredBefore(now),
              ),
            ),
          ),
        ),
      )
      .orderBy(asc(inboundDelivery.dueAt), asc(inboundDelivery.receivedAt))
      .limit(max);

    return rows.map(toKey);
  }

  async current(delivery: DeliveryKey): Promise<InboundDelivery | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(inboundDelivery)
        .where(this.keyOf(delivery))
        .limit(1),
    );

    return row ? toDelivery(row) : null;
  }

  async save(delivery: InboundDelivery): Promise<void> {
    const written = await this.context.db
      .update(inboundDelivery)
      .set({ ...columnsOf(delivery), version: delivery.version + 1 })
      .where(
        and(
          this.keyOf(delivery.key),
          eq(inboundDelivery.version, delivery.version),
        ),
      )
      .returning({ id: inboundDelivery.id });

    if (written.length === 0) {
      throw new InboundDeliveryVersionConflictError(delivery.id.value);
    }
  }

  async addressedTo(
    teamId: TeamId,
    max: number,
  ): Promise<readonly DeliveryVersion[]> {
    const rows = await this.context.db
      .select({ ...KEY, version: inboundDelivery.version })
      .from(inboundDelivery)
      .where(eq(inboundDelivery.teamId, teamId.value))
      .limit(max);

    return rows.map((row) => ({ key: toKey(row), version: row.version }));
  }

  async finishedBefore(
    at: Date,
    max: number,
  ): Promise<readonly FinishedDelivery[]> {
    const rows = await this.context.db
      .select({
        ...KEY,
        version: inboundDelivery.version,
        finishedAt: inboundDelivery.handledAt,
      })
      .from(inboundDelivery)
      .where(
        and(
          inArray(inboundDelivery.state, ['done', 'failed']),
          lt(inboundDelivery.handledAt, at),
        ),
      )
      .limit(max);

    return rows.flatMap(({ version, finishedAt, ...row }) =>
      finishedAt ? [{ key: toKey(row), version, finishedAt }] : [],
    );
  }

  async failedSince(since: Date, max: number): Promise<readonly DeliveryKey[]> {
    const rows = await this.context.db
      .select(KEY)
      .from(inboundDelivery)
      .where(
        and(
          eq(inboundDelivery.state, 'failed'),
          gte(inboundDelivery.handledAt, since),
        ),
      )
      .orderBy(asc(inboundDelivery.handledAt), asc(inboundDelivery.seq))
      .limit(max);

    return rows.map(toKey);
  }

  async remove(delivery: DeliveryVersion): Promise<void> {
    const removed = await this.context.db
      .delete(inboundDelivery)
      .where(
        and(
          this.keyOf(delivery.key),
          eq(inboundDelivery.version, delivery.version),
        ),
      )
      .returning({ id: inboundDelivery.id });

    if (removed.length === 0) {
      throw new InboundDeliveryVersionConflictError(delivery.key.id.value);
    }
  }

  private keyOf({ integration, teamId, id }: DeliveryKey) {
    return and(
      eq(inboundDelivery.integration, integration.value),
      eq(inboundDelivery.id, id.value),
      teamId
        ? eq(inboundDelivery.teamId, teamId.value)
        : isNull(inboundDelivery.teamId),
    );
  }
}
