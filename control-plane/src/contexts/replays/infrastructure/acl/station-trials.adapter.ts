import type {
  StationTrialsPort,
  TrialOrdering,
  TrialRequest,
} from '@replays/application/ports/station-trials.port';
import type { OracleAnswer } from '@replays/domain/services/oracle-answer';
import { MovesOnWords } from '@replays/domain/value-objects/moves-on-words.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { UNTRIALABLE } from '@replays/infrastructure/acl/trialable-runs.adapter';
import { WorkTrialRun } from '@replays/infrastructure/acl/work-trial-run';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type {
  TrialFollowUp,
  StationTrialsPort as WorkStationTrialsPort,
} from '@work/application/ports/station-trials.port';

const FOLLOW_UP: Readonly<Record<OracleAnswer, TrialFollowUp>> = {
  accepted: 'accepted',
  'sent-back': 'sent-back',
};

export class StationTrials implements StationTrialsPort {
  constructor(private readonly trials: WorkStationTrialsPort) {}

  async answers(original: RunId): Promise<readonly OracleAnswer[]> {
    const followUps = await this.trials.followUpsOf(original.value);

    return [
      ...(followUps?.accepted ? (['accepted'] as const) : []),
      ...(followUps?.sentBack ? (['sent-back'] as const) : []),
    ];
  }

  async order(request: TrialRequest): Promise<TrialOrdering> {
    const ordering = await this.trials.order({
      runId: request.run.value,
      basedOn: request.original.value,
      workspaceId: request.workspaceId.value,
      lineId: request.lineId.value,
      stationId: request.stationId.value,
      config: request.block.value,
      ...(request.line ? { repositories: request.line.repositories } : {}),
      memories: request.memories.value,
      followUp: request.answer && FOLLOW_UP[request.answer],
      upToItsAsk: request.upToItsAsk,
    });

    if (ordering.outcome === 'untrialable') {
      return {
        ordered: false,
        unreplayableReason: UNTRIALABLE[ordering.reason],
      };
    }

    return {
      ordered: true,
      trial: new WorkTrialRun(
        ordering.order,
        ordering.checkouts,
        nonEmpty(ordering.fingerprint)
          ? StationFingerprint.of(ordering.fingerprint)
          : null,
        MovesOnWords.of(ordering.movesOnAfter),
        ordering.asOf,
      ),
    };
  }

  withdraw(run: RunId): Promise<void> {
    return this.trials.withdraw(run.value);
  }
}
