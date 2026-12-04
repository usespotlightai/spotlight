import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { devClock } from '@platform/persistence/drizzle/schemas/dev-clock.schema';
import type { DevClockStore } from '@platform/time/dev-clock';
import { firstOf } from '@shared-kernel/domain/item-at';
import { sql } from 'drizzle-orm';

@Injectable()
export class DrizzleDevClockStore implements DevClockStore {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async aheadMs(): Promise<number> {
    const rows = await this.db
      .select({ aheadMs: devClock.aheadMs })
      .from(devClock);

    return firstOf(rows)?.aheadMs ?? 0;
  }

  async advance(byMs: number, at: Date): Promise<number> {
    const rows = await this.db
      .insert(devClock)
      .values({ aheadMs: byMs, movedAt: at })
      .onConflictDoUpdate({
        target: devClock.id,
        set: { aheadMs: sql`${devClock.aheadMs} + ${byMs}`, movedAt: at },
      })
      .returning({ aheadMs: devClock.aheadMs });

    return firstOf(rows)?.aheadMs ?? byMs;
  }

  async rewind(): Promise<void> {
    await this.db.delete(devClock);
  }
}
