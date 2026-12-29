import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { endedOnlyByCancel } from '@runs/application/contracts/run-failure.contract';
import {
  RUN_FACTS,
  type RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TaskLineRunsPort } from '@work/application/ports/task-line-runs.port';
import type { EndedLineRun } from '@work/domain/services/run-sent-back';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import { and, eq, isNull } from 'drizzle-orm';

@Injectable()
export class DrizzleTaskLineRuns implements TaskLineRunsPort {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(RUN_FACTS) private readonly facts: RunFactsPort,
  ) {}

  async endedAt(
    taskId: TaskId,
    stationId: StationId,
  ): Promise<readonly EndedLineRun[]> {
    const rows = await this.context.db
      .select({
        runId: dispatch.id,
        endedAt: dispatch.endedAt,
        outcome: dispatch.outcome,
        failure: dispatch.failure,
      })
      .from(dispatch)
      .where(
        and(
          eq(dispatch.kind, 'task'),
          eq(dispatch.driver, 'line'),
          eq(dispatch.taskId, taskId.value),
          eq(dispatch.stationId, stationId.value),
          isNull(dispatch.refused),
        ),
      );
    const unheard = rows.filter((each) => each.endedAt === null);
    const facts =
      unheard.length === 0
        ? []
        : await this.facts.of(unheard.map((each) => RunId.of(each.runId)));

    return [
      ...rows.flatMap(({ runId, endedAt, outcome, failure }) =>
        endedAt
          ? [
              {
                runId: RunId.of(runId),
                endedAt,
                onlyCancelled: endedOnlyByCancel({
                  cancelled: outcome === 'cancelled',
                  failure,
                }),
              },
            ]
          : [],
      ),
      ...facts.flatMap(({ runId, ended, endedAt, state, failure }) =>
        ended && endedAt
          ? [
              {
                runId,
                endedAt,
                onlyCancelled: endedOnlyByCancel({
                  cancelled: state === 'cancelled',
                  failure,
                }),
              },
            ]
          : [],
      ),
    ];
  }
}
