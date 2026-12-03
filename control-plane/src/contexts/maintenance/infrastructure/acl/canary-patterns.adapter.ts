import type { CanaryPatternReadings } from '@maintenance/application/services/canary-pattern-readings.service';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type {
  CanaryPatternReading,
  CanaryPatternRequest,
  CanaryPatternsPort,
} from '@replays/application/ports/canary-patterns.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A pattern asks a station search under the name pattern-<its id>, as the routes adapter names it.
const ASKED = /^pattern-(.+)$/;

export class MaintenanceCanaryPatterns implements CanaryPatternsPort {
  constructor(private readonly readings: CanaryPatternReadings) {}

  async read(
    request: CanaryPatternRequest,
  ): Promise<CanaryPatternReading | null> {
    const asked = request.askNames
      .map((name) => ASKED.exec(name)?.[1])
      .find((each) => nonEmpty(each));

    return nonEmpty(asked)
      ? this.readings.read({
          patternId: PatternId.of(asked),
          workspaceId: WorkspaceId.of(request.workspaceId),
          teamId: TeamId.of(request.teamId),
          runs: request.runs.map((each) => ({
            runId: RunId.of(each.runId),
            taskId: TaskId.of(each.taskId),
          })),
        })
      : null;
  }
}
