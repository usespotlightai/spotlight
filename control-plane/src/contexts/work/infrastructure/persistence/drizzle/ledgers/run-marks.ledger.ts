import { Injectable } from '@nestjs/common';
import { DrizzleEffects } from '@platform/effects/drizzle-effects';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { Effect } from '@shared-kernel/application/ports/effects.port';
import type { RunMarksPort } from '@work/application/ports/run-marks.port';

@Injectable()
export class DrizzleRunMarks implements RunMarksPort {
  constructor(private readonly context: DrizzleContext) {}

  // A second connection inside a transaction waits for the pool, and enough of them wait for each other.
  async keep(mark: Effect): Promise<void> {
    await new DrizzleEffects(this.context.db).claim(mark);
  }
}
