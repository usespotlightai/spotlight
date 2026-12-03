import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type {
  RunToolUseReaderPort,
  RunToolUseRow,
} from '@work/application/ports/run-tool-use-reader.port';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import { toolUse } from '@work/infrastructure/persistence/drizzle/schemas/tool-use.schema';
import { and, eq, inArray } from 'drizzle-orm';

@Injectable()
export class DrizzleRunToolUseReader implements RunToolUseReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async of(runIds: readonly string[]): Promise<readonly RunToolUseRow[]> {
    const wanted = [...new Set(runIds)];

    if (wanted.length === 0) {
      return [];
    }

    const [runs, uses] = await Promise.all([
      this.db
        .select({
          runId: dispatch.id,
          orderedAt: dispatch.orderedAt,
          config: dispatch.stationConfig,
        })
        .from(dispatch)
        .where(and(inArray(dispatch.id, wanted), eq(dispatch.kind, 'task'))),
      this.db
        .selectDistinct({ runId: toolUse.runId, tool: toolUse.tool })
        .from(toolUse)
        .where(inArray(toolUse.runId, wanted)),
    ]);
    const used = new Map<string, string[]>();

    for (const each of uses) {
      used.set(each.runId, [...(used.get(each.runId) ?? []), each.tool]);
    }

    return runs.map((run) => ({
      runId: run.runId,
      orderedAt: run.orderedAt,
      tools: run.config?.tools ?? [],
      used: used.get(run.runId) ?? [],
    }));
  }
}
