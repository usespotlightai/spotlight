import type {
  JudgedRun,
  JudgedRunsPort,
} from '@replays/application/ports/judged-runs.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunEvidencePort } from '@work/application/ports/run-evidence.port';

export class JudgedRuns implements JudgedRunsPort {
  constructor(private readonly runs: RunEvidencePort) {}

  async of(runId: RunId): Promise<JudgedRun | null> {
    const run = await this.runs.of(runId.value);

    return (
      run && {
        title: run.title,
        description: run.description,
        taskBranch: run.branch,
        baseBranch: run.base,
        steps: run.steps.map((each) => ({
          index: each.index,
          kind: each.kind,
          tool: each.tool,
          text: each.text,
          input: each.input,
          output: each.output,
        })),
        hunks: run.hunks.map((each) => ({
          id: each.id,
          path: each.path,
          header: each.header,
          lines: each.lines,
        })),
        blockedTools: [...run.blockedTools],
        replayed: run.trial,
        handover: run.handover && {
          note: run.handover.note,
          to: run.handover.to,
        },
        ownChange: run.ownChange,
        stationRound: run.stationRound && {
          round: run.stationRound.round,
          asks: [...run.stationRound.asks],
        },
      }
    );
  }
}
