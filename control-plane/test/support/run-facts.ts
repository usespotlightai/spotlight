import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { SystemClock } from '@platform/time/system-clock';
import { RunReadModel } from '@runs/application/services/run-read-model.service';
import { DrizzleRunFactsReader } from '@runs/infrastructure/persistence/drizzle/readers/run-facts.reader';
import { DrizzleRunJournals } from '@runs/infrastructure/persistence/drizzle/readers/run-journals';
import { DrizzleUsageLimitHoldRepository } from '@runs/infrastructure/persistence/drizzle/repositories/usage-limit-hold.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';

export const runReadModelIn = (
  context: DrizzleContext,
  clock: ClockPort = new SystemClock(),
): RunReadModel =>
  new RunReadModel(
    new DrizzleRunFactsReader(context),
    new DrizzleUsageLimitHoldRepository(context),
    clock,
  );

export const runFactsOver = (db: DrizzleDatabase): RunReadModel =>
  runReadModelIn(new DrizzleContext(db));

export const runJournalsOver = (db: DrizzleDatabase): DrizzleRunJournals =>
  new DrizzleRunJournals(db);
