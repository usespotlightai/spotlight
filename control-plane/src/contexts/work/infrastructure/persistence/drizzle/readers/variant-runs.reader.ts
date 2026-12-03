import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type {
  VariantRun,
  VariantRunsPort,
} from '@work/application/ports/variant-runs.port';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import { and, asc, eq, isNull } from 'drizzle-orm';

@Injectable()
export class DrizzleVariantRuns implements VariantRunsPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async ofVariant(variantId: string): Promise<readonly VariantRun[]> {
    const rows = await this.db
      .select({
        runId: dispatch.id,
        taskId: dispatch.taskId,
        arm: dispatch.variantArm,
        orderedAt: dispatch.orderedAt,
      })
      .from(dispatch)
      .where(and(eq(dispatch.variantId, variantId), isNull(dispatch.refused)))
      .orderBy(asc(dispatch.orderedAt), asc(dispatch.id));

    return rows.flatMap(({ taskId, arm, ...row }) =>
      taskId !== null && arm !== null ? [{ ...row, taskId, arm }] : [],
    );
  }
}
