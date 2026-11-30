import type {
  RecordedAttemptsPage,
  RunTrailsPort,
} from '@maintenance/application/ports/run-trails.port';
import type {
  RecordedTaskAttempt,
  TrailAttempt,
  TrailRead,
} from '@maintenance/domain/value-objects/run-trail';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskRunTrailsPort } from '@work/application/ports/task-run-trails.port';

type RunTrail = Extract<
  Awaited<ReturnType<TaskRunTrailsPort['trailOf']>>,
  { readonly kind: 'read' }
>['trail'];

const trailAttemptOf = (trail: RunTrail): TrailAttempt => ({
  steps: trail.steps,
  calls: trail.calls.map((call) => ({
    step: call.step,
    journalStep: call.journalStep,
    subagentId: call.subagentId,
    server: call.server,
    tool: call.tool,
    kind: call.kind,
    title: call.title,
    paths: [...call.paths],
    input: call.input,
    inputCut: call.inputCut,
    output: call.output && {
      head: call.output.head,
      omittedLines: call.output.omittedLines,
      tail: call.output.tail,
      failureLines: [...call.output.failureLines],
    },
    failed: call.ending === 'failed',
    startedAt: call.startedAt,
  })),
  spending: trail.spending.map((each) => ({
    at: each.at,
    session: each.session,
    subagentId: each.subagentId,
    cost: each.cost && { ...each.cost },
  })),
  timing: trail.timing && {
    startedAt: trail.timing.startedAt,
    readyAt: trail.timing.readyAt,
    agentEndedAt: trail.timing.agentEndedAt,
    setupSteps: trail.timing.setupSteps.map((each) => ({
      name: each.name,
      ms: each.ms,
    })),
  },
});

export class RunTrails implements RunTrailsPort {
  constructor(private readonly trails: TaskRunTrailsPort) {}

  recordedAttemptOf(
    runId: RunId,
    attempt: number,
  ): Promise<RecordedTaskAttempt | null> {
    return this.trails.recordedAttemptOf(runId, attempt);
  }

  async trailOf(runId: RunId, attempt: number): Promise<TrailRead> {
    const read = await this.trails.trailOf(runId, attempt);

    if (read.kind !== 'read') {
      return read;
    }

    try {
      return { kind: 'read', trail: trailAttemptOf(read.trail) };
    } catch (error) {
      return { kind: 'unbuilt', error };
    }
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
