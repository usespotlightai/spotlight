import type { PatternSignals } from '@maintenance/application/services/pattern-signals.service';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { patternSignalOf } from '@maintenance/domain/services/pattern-signal';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { distinct } from '@shared-kernel/domain/distinct';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface CanaryPatternRuns {
  readonly patternId: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly runs: readonly { readonly runId: RunId; readonly taskId: TaskId }[];
}

export interface CanaryPatternRead {
  readonly from: 'signal' | 'corrections';
  readonly shown: ReadonlyMap<string, boolean | null>;
}

// Reads a canary's runs on the pattern its search was asked for: on the pattern's per-run signal where a run shows it, else on whether a correction faults the run.
export class CanaryPatternReadings {
  constructor(
    private readonly patterns: PatternRepository,
    private readonly corrections: CorrectionRepository,
    private readonly signals: PatternSignals,
  ) {}

  async read(asked: CanaryPatternRuns): Promise<CanaryPatternRead | null> {
    const pattern = await this.patterns.find(asked.patternId);

    if (!pattern?.workspaceId.equals(asked.workspaceId)) {
      return null;
    }

    const definition = patternSignalOf(pattern);

    if (definition.observable && definition.signal.mode !== 'judged-claim') {
      return {
        from: 'signal',
        shown: await this.signals.scored({
          workspaceId: asked.workspaceId,
          teamId: asked.teamId,
          signal: definition.signal,
          runs: asked.runs,
        }),
      };
    }

    const corrected = new Set(
      (
        await this.corrections.ofTasks(
          distinct(asked.runs.map((each) => each.taskId)),
        )
      )
        .filter((each) => each.faultsItsRun)
        .map((each) => each.runId.value),
    );

    return {
      from: 'corrections',
      shown: new Map(
        asked.runs.map((each) => [
          each.runId.value,
          corrected.has(each.runId.value),
        ]),
      ),
    };
  }
}
