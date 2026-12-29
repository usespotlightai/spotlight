import type { RoutineWakeUpsPort } from '@agents/application/ports/routine-wake-ups.port';
import type { RoutineWakeUp } from '@agents/domain/value-objects/ended-turn.vo';
import type { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import {
  wakeUp,
  wakeUpCause,
} from '@agents/infrastructure/persistence/drizzle/schemas/wake-up.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { and, asc, eq, exists, gt, or } from 'drizzle-orm';

/** The wake-ups that a routine asked for. A later turn asks for a new one only once the one before was admitted. */
@Injectable()
export class DrizzleRoutineWakeUps implements RoutineWakeUpsPort {
  constructor(private readonly context: DrizzleContext) {}

  async after(
    { agentId, routineId }: { agentId: AgentId; routineId: RoutineId },
    last: WakeUpId | null,
  ): Promise<readonly RoutineWakeUp[]> {
    const { db } = this.context;
    const before = last
      ? firstOf(
          await db
            .select({ id: wakeUp.id, requestedAt: wakeUp.requestedAt })
            .from(wakeUp)
            .where(eq(wakeUp.id, last.value)),
        )
      : undefined;
    const rows = await db
      .select({ id: wakeUp.id, state: wakeUp.state, outcome: wakeUp.outcome })
      .from(wakeUp)
      .where(
        and(
          eq(wakeUp.agentId, agentId.value),
          before &&
            or(
              gt(wakeUp.requestedAt, before.requestedAt),
              and(
                eq(wakeUp.requestedAt, before.requestedAt),
                gt(wakeUp.id, before.id),
              ),
            ),
          exists(
            db
              .select({ id: wakeUpCause.wakeUpId })
              .from(wakeUpCause)
              .where(
                and(
                  eq(wakeUpCause.wakeUpId, wakeUp.id),
                  eq(wakeUpCause.routineId, routineId.value),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(wakeUp.requestedAt), asc(wakeUp.id));

    return rows.map((row) => ({ ...row, id: WakeUpId.of(row.id) }));
  }
}
