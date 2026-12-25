import { runner } from '@runners/infrastructure/persistence/drizzle/schemas/runner.schema';
import { gt, lte, type SQL, sql } from 'drizzle-orm';

// When Spotlight last heard from a runner that has not ended.
export const lastHeard = sql`coalesce(${runner.lastHeartbeatAt}, ${runner.claimedAt}, ${runner.startedAt})`;

const moment = (at: Date) => sql.param(at, runner.startedAt);

export const silentSince = (at: Date): SQL => lte(lastHeard, moment(at));

export const heardAfter = (at: Date): SQL => gt(lastHeard, moment(at));
