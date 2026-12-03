import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { ContentHashPort } from '@work/application/ports/content-hash.port';
import type { StationVariantsPort } from '@work/application/ports/station-variants.port';
import type { CandidateLines } from '@work/application/services/candidate-lines.service';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import {
  armOf,
  type DispatchVariant,
} from '@work/domain/value-objects/dispatch-variant';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

export interface VariedLine {
  readonly line: LineMap;
  readonly variant: DispatchVariant | null;
}

// The line a task run orders against: the station's variant for tasks in its share while one runs, the live line otherwise.
export class VariantLines {
  constructor(
    private readonly variants: StationVariantsPort,
    private readonly candidates: CandidateLines,
    private readonly hash: ContentHashPort,
    private readonly logger: LoggerPort,
  ) {}

  async forTask(task: Task, line: LineMap): Promise<VariedLine> {
    try {
      return await this.varied(task, line);
    } catch (error) {
      this.logger.warn(
        { err: error, taskId: task.id.value },
        'Ordering the run on the live station config: its station variant could not be read',
      );
      return { line, variant: null };
    }
  }

  private async varied(task: Task, line: LineMap): Promise<VariedLine> {
    const variant = await this.variants.at(task.stationId);
    const station = line.stationAt(task.stationId);

    // A task opened before the variant stays on the config it started on.
    if (
      !variant ||
      !station ||
      task.createdAt.getTime() < variant.openedAt.getTime()
    ) {
      return { line, variant: null };
    }

    const arm = armOf(variant, task.id.value, (text) => this.hash.sha256(text));

    if (arm === 'live') {
      return { line, variant: { id: variant.id, arm } };
    }

    const varied = await this.candidates.withStation(
      { line, station },
      variant.block,
    );

    if (!varied.ok) {
      this.logger.warn(
        {
          variantId: variant.id,
          taskId: task.id.value,
          problems: varied.problems.map((each) => each.reason),
        },
        'Ordering the run on the live station config: its variant no longer fits the line',
      );
      return { line, variant: null };
    }

    return { line: varied.line, variant: { id: variant.id, arm } };
  }
}
