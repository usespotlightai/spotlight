import type { CanaryPatternReadings } from '@maintenance/application/services/canary-pattern-readings.service';
import { patternAskingAs } from '@maintenance/infrastructure/acl/search-ask-name';
import type {
  CanaryPatternReading,
  CanaryPatternRequest,
  CanaryPatternsPort,
} from '@replays/application/ports/canary-patterns.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class MaintenanceCanaryPatterns implements CanaryPatternsPort {
  constructor(private readonly readings: CanaryPatternReadings) {}

  async read(
    request: CanaryPatternRequest,
  ): Promise<CanaryPatternReading | null> {
    const asked = request.askNames
      .map(patternAskingAs)
      .find((each) => each !== null);

    return asked
      ? this.readings.read({
          patternId: asked,
          workspaceId: WorkspaceId.of(request.workspaceId),
          teamId: TeamId.of(request.teamId),
          runs: request.runs.map((each) => ({
            runId: RunId.of(each.runId),
            taskId: TaskId.of(each.taskId),
            ...(each.against
              ? { against: each.against.map((run) => RunId.of(run)) }
              : {}),
          })),
        })
      : null;
  }
}
