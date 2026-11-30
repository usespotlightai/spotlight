import type {
  RecordedAttemptsPage,
  RunTrailsPort,
} from '@maintenance/application/ports/run-trails.port';
import type {
  RecordedTaskAttempt,
  TrailAttempt,
} from '@maintenance/domain/value-objects/run-trail';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskRunTrailsPort } from '@work/application/ports/task-run-trails.port';

export class RunTrails implements RunTrailsPort {
  constructor(private readonly trails: TaskRunTrailsPort) {}

  recordedAttemptOf(
    runId: RunId,
    attempt: number,
  ): Promise<RecordedTaskAttempt | null> {
    return this.trails.recordedAttemptOf(runId, attempt);
  }

  async trailOf(runId: RunId, attempt: number): Promise<TrailAttempt | null> {
    const trail = await this.trails.trailOf(runId, attempt);

    return (
      trail && {
        steps: trail.steps,
        calls: trail.calls.map((call) => ({
          step: call.step,
          server: call.server,
          tool: call.tool,
          kind: call.kind,
          title: call.title,
          input: call.input,
          output: call.output,
          failed: call.ending === 'failed',
          startedAt: call.startedAt,
        })),
        spending: trail.spending.map((each) => ({
          at: each.at,
          session: each.session,
          cost: each.cost && { ...each.cost },
        })),
      }
    );
  }

  async recordedAttemptsOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, readonly number[]>> {
    const attempts = new Map<string, number[]>();

    for (const each of await this.trails.recordedAttemptsOf(runIds)) {
      attempts.set(each.runId, [
        ...(attempts.get(each.runId) ?? []),
        each.attempt,
      ]);
    }

    return attempts;
  }

  recordedTaskAttemptsSince(
    since: Date,
    after: string | null,
    max: number,
  ): Promise<RecordedAttemptsPage> {
    return this.trails.recordedTaskAttemptsSince(since, after, max);
  }
}
