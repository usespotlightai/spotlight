import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { and, inArray, isNull } from 'drizzle-orm';

import * as schema from './schema';

// Whether the subscribers handled every event recorded for them so far.
export const allDelivered = async (
  db: DrizzleDatabase,
  subscribers: readonly string[],
): Promise<boolean> => {
  const awaited = await db
    .select({ eventId: schema.eventDelivery.eventId })
    .from(schema.eventDelivery)
    .where(
      and(
        inArray(schema.eventDelivery.subscriber, [...subscribers]),
        isNull(schema.eventDelivery.deliveredAt),
      ),
    )
    .limit(1);

  return awaited.length === 0;
};
