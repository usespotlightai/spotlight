import type {
  CorrectionsWithoutRunOf,
  CorrectionsWithoutRunPort,
} from '@maintenance/application/ports/corrections-without-run.port';
import type { CorrectionWithoutRun } from '@maintenance/domain/value-objects/correction-without-run';
import { correctionWithoutRun } from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, count, eq, gte, lt } from 'drizzle-orm';

@Injectable()
export class DrizzleCorrectionsWithoutRun implements CorrectionsWithoutRunPort {
  constructor(private readonly context: DrizzleContext) {}

  async add(said: CorrectionWithoutRun): Promise<void> {
    await this.context.db
      .insert(correctionWithoutRun)
      .values({
        workspaceId: said.workspaceId.value,
        teamId: said.teamId.value,
        lineId: said.lineId.value,
        taskId: said.taskId.value,
        source: said.source,
        key: said.key,
        reviewedHead: said.reviewedHead,
        reason: said.reason,
        at: said.at,
      })
      .onConflictDoNothing();
  }

  async countOnLine(lineId: LineId, from: Date, to: Date): Promise<number> {
    const rows = await this.context.db
      .select({ corrections: count() })
      .from(correctionWithoutRun)
      .where(
        and(
          eq(correctionWithoutRun.lineId, lineId.value),
          gte(correctionWithoutRun.at, from),
          lt(correctionWithoutRun.at, to),
        ),
      );

    return firstOf(rows)?.corrections ?? 0;
  }

  async keptIn(workspaceId: WorkspaceId, key: string): Promise<boolean> {
    const rows = await this.context.db
      .select({ key: correctionWithoutRun.key })
      .from(correctionWithoutRun)
      .where(
        and(
          eq(correctionWithoutRun.workspaceId, workspaceId.value),
          eq(correctionWithoutRun.key, key),
        ),
      )
      .limit(1);

    return rows.length > 0;
  }

  async remove(of: CorrectionsWithoutRunOf): Promise<void> {
    await this.context.db
      .delete(correctionWithoutRun)
      .where(
        'lineId' in of
          ? eq(correctionWithoutRun.lineId, of.lineId.value)
          : 'teamId' in of
            ? eq(correctionWithoutRun.teamId, of.teamId.value)
            : 'workspaceId' in of
              ? eq(correctionWithoutRun.workspaceId, of.workspaceId.value)
              : and(
                  eq(correctionWithoutRun.taskId, of.taskId.value),
                  of.key === undefined
                    ? undefined
                    : eq(correctionWithoutRun.key, of.key),
                ),
      );
  }
}
