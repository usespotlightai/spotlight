import { LIVE_SANDBOX_STATES } from '@runners/domain/lifecycles/sandbox.lifecycle';
import { sandbox } from '@runners/infrastructure/persistence/drizzle/schemas/runner.schema';
import { and, inArray, isNotNull, type SQL } from 'drizzle-orm';

export const isIdleSandbox = (): SQL | undefined =>
  and(
    inArray(sandbox.state, [...LIVE_SANDBOX_STATES]),
    isNotNull(sandbox.idleSince),
  );
