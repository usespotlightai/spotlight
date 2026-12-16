import type { PatternSignals } from '@maintenance/application/services/pattern-signals.service';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { patternSignalOf } from '@maintenance/domain/services/pattern-signal';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface CanaryPatternRuns {
  readonly patternId: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  // against: the live arm's runs a variant run is compared with where the signal compares.
  readonly runs: readonly {
    readonly runId: RunId;
    readonly taskId: TaskId;
    readonly against?: readonly RunId[];
  }[];
}

export interface CanaryPatternRead {
  readonly from: 'signal' | 'corrections';
  readonly shown: ReadonlyMap<string, boolean | null>;
}

// Reads a canary's runs on the pattern its search was asked for: a usage pattern on its per-run signal, a pattern of corrections on whether one of its own corrections faults the run. Null when neither can be read.
export class CanaryPatternReadings {
  constructor(
    private readonly patterns: PatternRepository,
    private readonly corrections: CorrectionRepository,
    private readonly signals: PatternSignals,
  ) {}

  async read(asked: CanaryPatternRuns): Promise<CanaryPatternRead | null> {
    const pattern = await this.patterns.find(asked.patternId);

    if (
      !pattern?.workspaceId.equals(asked.workspaceId) ||
      !pattern.teamId.equals(asked.teamId)
    ) {
      return null;
    }

    const { evidence } = pattern;

    if (evidence.source === 'corrections') {
      const ofPattern = await this.corrections.find(
        evidence.members.map((each) => each.correctionId),
      );
      const corrected = new Set(
        ofPattern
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

    const definition = patternSignalOf(pattern);

    return definition.observable
      ? {
          from: 'signal',
          shown: await this.signals.scored({
            workspaceId: asked.workspaceId,
            teamId: asked.teamId,
            signal: definition.signal,
            runs: asked.runs,
          }),
        }
      : null;
  }
}
