import type { PatternSignals } from '@maintenance/application/services/pattern-signals.service';
import { signalOfCode } from '@maintenance/domain/services/pattern-signal';
import type {
  PatternSignalsPort,
  RunSignal,
  SignalRunsRequest,
} from '@replays/application/ports/pattern-signals.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const runSignalOf = (shown: boolean | null | undefined): RunSignal => {
  if (shown === true) {
    return 'shown';
  }

  return shown === false ? 'clear' : 'unread';
};

export class PatternSignalRuns implements PatternSignalsPort {
  constructor(
    private readonly signals: PatternSignals,
    private readonly logger: LoggerPort,
  ) {}

  async scored(
    request: SignalRunsRequest,
  ): Promise<ReadonlyMap<string, RunSignal>> {
    const signal = signalOfCode(request.code);

    if (!signal) {
      this.logger.error(
        { code: request.code },
        'A search holds a pattern signal Spotlight cannot read, so none of its runs can be scored on it.',
      );
    }
    const scored = signal
      ? await this.signals.scored({
          workspaceId: WorkspaceId.of(request.workspaceId),
          teamId: TeamId.of(request.teamId),
          signal,
          runs: request.runs.map((each) => ({
            runId: RunId.of(each.runId),
            taskId: TaskId.of(each.taskId),
            ...(each.against
              ? { against: each.against.map((run) => RunId.of(run)) }
              : {}),
          })),
        })
      : new Map<string, boolean | null>();

    return new Map(
      request.runs.map((each) => [
        each.runId,
        runSignalOf(scored.get(each.runId)),
      ]),
    );
  }
}
