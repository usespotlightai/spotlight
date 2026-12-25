import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { autoSearched } from './app';
import { allDelivered } from './event-deliveries';
import { eventually } from './eventually';
import * as schema from './schema';

export interface SearchPolicyTerms {
  readonly iterations: number;
  readonly ceiling: number;
  readonly repeats?: number;
  readonly objective?: 'success' | 'cost';
  readonly requestsPerDay?: number;
}

export interface SearchedStation {
  readonly app: INestApplication;
  readonly db: DrizzleDatabase;
  readonly lineId: string;
  readonly stationId: string;
}

export const policyAt = async (
  { db, lineId, stationId }: SearchedStation,
  terms: SearchPolicyTerms,
  line: { readonly monthlyCeiling?: number } = {},
): Promise<void> => {
  await db
    .update(schema.line)
    .set({
      search: {
        enabled: true,
        monthlyCeiling: line.monthlyCeiling ?? 1_000,
        currency: 'USD',
        ceiling: terms.ceiling,
        period: '7d',
        onAlert: true,
        cooldown: '1h',
      },
    })
    .where(eq(schema.line.id, lineId));
  await db
    .update(schema.station)
    .set({
      search: {
        enabled: null,
        ceiling: terms.ceiling,
        period: null,
        onAlert: null,
        cooldown: null,
        agent: { harness: 'claude-code', model: null, effort: 'high' },
        iterations: terms.iterations,
        repeats: terms.repeats ?? null,
        objective: terms.objective ?? null,
        ...(terms.requestsPerDay === undefined
          ? {}
          : { requestsPerDay: terms.requestsPerDay }),
      },
    })
    .where(eq(schema.station.id, stationId));
};

export const scheduleOf = async ({
  db,
  stationId,
}: SearchedStation): Promise<
  typeof schema.stationSearchSchedule.$inferSelect | undefined
> =>
  firstOf(
    await db
      .select()
      .from(schema.stationSearchSchedule)
      .where(eq(schema.stationSearchSchedule.stationId, stationId)),
  );

export const dueNow = async (
  { db, stationId }: SearchedStation,
  over: { readonly lastStartedAt?: Date | null } = {},
): Promise<void> => {
  await db
    .update(schema.stationSearchSchedule)
    .set({
      checkAfter: new Date(0),
      ...(over.lastStartedAt === undefined
        ? {}
        : { lastStartedAt: over.lastStartedAt }),
    })
    .where(eq(schema.stationSearchSchedule.stationId, stationId));
};

const REJECTION_SUBSCRIBERS = [
  'replays.remember-config-rejected-by-person',
  'replays.remember-reverted-config-rejected',
];

// Lifts the cooldown a rejected or reverted config starts at the station.
// The rejection reaches the schedule by an event of its own, maybe after others heard of the closed pull request, so this first waits until each such event is delivered.
export const cooldownLifted = async ({
  db,
  stationId,
}: Pick<SearchedStation, 'db' | 'stationId'>): Promise<void> => {
  await eventually(() => allDelivered(db, REJECTION_SUBSCRIBERS), 60_000);
  await db
    .update(schema.stationSearchSchedule)
    .set({ lastRejectedAt: null })
    .where(eq(schema.stationSearchSchedule.stationId, stationId));
};

export const activeSearchAt = async ({
  db,
  stationId,
}: SearchedStation): Promise<
  typeof schema.replaySearch.$inferSelect | undefined
> =>
  firstOf(
    await db
      .select()
      .from(schema.replaySearch)
      .where(
        and(
          eq(schema.replaySearch.stationId, stationId),
          inArray(schema.replaySearch.state, [
            'seeding',
            'searching',
            'holding-out',
          ]),
        ),
      ),
  );

const SEARCH_RUN_SUBSCRIBERS = [
  'replays.dispatch-search-iteration',
  'replays.cancel-ended-search',
];

export const searchRunsSettled = async (
  db: DrizzleDatabase,
  searchId: string,
): Promise<boolean> => {
  const deliveries = await db
    .select({ deliveredAt: schema.eventDelivery.deliveredAt })
    .from(schema.eventDelivery)
    .innerJoin(
      schema.eventOutbox,
      eq(schema.eventOutbox.id, schema.eventDelivery.eventId),
    )
    .where(
      and(
        inArray(schema.eventDelivery.subscriber, SEARCH_RUN_SUBSCRIBERS),
        sql`${schema.eventOutbox.payload} -> 'searchId' ->> 'value' = ${searchId}`,
      ),
    );

  if (deliveries.some((each) => each.deliveredAt === null)) {
    return false;
  }

  const queued = await db
    .select({ id: schema.run.id })
    .from(schema.run)
    .where(
      and(
        eq(schema.run.requesterOwner, 'replays'),
        eq(schema.run.requesterKind, 'search'),
        eq(schema.run.requesterId, searchId),
        eq(schema.run.state, 'queued'),
      ),
    );

  return queued.length === 0;
};

export const searchStarted = async (
  at: SearchedStation,
  terms: SearchPolicyTerms,
): Promise<{ id: string; seedReplayId: string }> => {
  await policyAt(at, terms);
  await dueNow(at, { lastStartedAt: null });
  await autoSearched(at.app);

  const started = await activeSearchAt(at);

  if (started === undefined) {
    throw new Error(
      `Spotlight started no search: ${(await scheduleOf(at))?.lastSkipReason ?? 'it waits'}`,
    );
  }

  const seedReplayId = started.seedReplay.replayId;

  await eventually(
    async () =>
      (
        await at.db
          .select({ id: schema.replay.id })
          .from(schema.replay)
          .where(eq(schema.replay.id, seedReplayId))
      ).length > 0,
    60_000,
  );

  return { id: started.id, seedReplayId };
};
