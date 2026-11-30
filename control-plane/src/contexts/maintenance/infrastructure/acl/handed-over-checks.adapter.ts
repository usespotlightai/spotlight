import type { RunCheckFailuresPort } from '@change-review/application/ports/run-check-failures.port';
import type { StationWindowRunsPort } from '@insights/application/ports/station-window-runs.port';
import type {
  FailedChecksRead,
  HandedOverChecksPort,
} from '@maintenance/application/ports/handed-over-checks.port';
import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import type {
  ChecksRead,
  FailedCheck,
} from '@maintenance/domain/value-objects/failed-check';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export class HandedOverChecks implements HandedOverChecksPort {
  constructor(
    private readonly runs: StationWindowRunsPort,
    private readonly checks: RunCheckFailuresPort,
  ) {}

  async failedBetween(
    place: UsageRunsPlace,
    read: FailedChecksRead,
  ): Promise<ChecksRead> {
    const runs = await this.runs.between(
      {
        workspaceId: place.workspaceId.value,
        teamId: place.teamId.value,
        stationId: place.stationId.value,
      },
      { after: read.after, until: read.until, count: read.runs + 1 },
    );

    if (runs.length > read.runs) {
      return { kind: 'cut', cap: { most: read.runs, of: 'runs' } };
    }

    const byId = new Map(runs.map((each) => [each.runId, each]));
    const failures = await this.checks.ofRuns(place.workspaceId.value, {
      runIds: [...byId.keys()],
      perCheck: read.perCheck + 1,
      outputTail: read.outputTail,
    });
    const perCheck = new Map<string, number>();

    for (const each of failures) {
      const check = JSON.stringify([each.repository, each.command]);
      perCheck.set(check, (perCheck.get(check) ?? 0) + 1);
    }

    if ([...perCheck.values()].some((count) => count > read.perCheck)) {
      return {
        kind: 'cut',
        cap: { most: read.perCheck, of: 'failures of one check' },
      };
    }

    return {
      kind: 'read',
      failures: failures.flatMap((failure): FailedCheck[] => {
        const run = byId.get(failure.runId);

        return run
          ? [
              {
                runId: RunId.of(run.runId),
                taskId: TaskId.of(run.taskId),
                beganAt: run.beganAt,
                repository: failure.repository,
                command: failure.command,
                output: failure.output,
              },
            ]
          : [];
      }),
    };
  }
}
