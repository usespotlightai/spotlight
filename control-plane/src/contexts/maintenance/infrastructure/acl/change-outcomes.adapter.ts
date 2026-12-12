import type { ConfigChangeVerdictsPort } from '@insights/application/ports/config-change-verdicts.port';
import type {
  ChangeOutcomeAsk,
  ChangeOutcomesPort,
} from '@maintenance/application/ports/change-outcomes.port';
import type { StationOutcome } from '@maintenance/domain/services/config-change-verdict';

export class ChangeOutcomes implements ChangeOutcomesPort {
  constructor(private readonly verdicts: ConfigChangeVerdictsPort) {}

  async atStation(ask: ChangeOutcomeAsk): Promise<StationOutcome> {
    const verdict = await this.verdicts.ofPullRequest({
      workspaceId: ask.workspaceId.value,
      stationId: ask.stationId.value,
      pullRequest: ask.pullRequest.value,
    });

    switch (verdict.state) {
      case 'unknown':
      case 'measuring':
        return { kind: 'measuring' };
      case 'superseded':
      case 'uncompared':
        return { kind: 'uncompared' };
      case 'measured':
        return {
          kind: 'measured',
          worseOn: [...verdict.worseOn],
          runsBefore: verdict.runsBefore,
          runsAfter: verdict.runsAfter,
        };
    }
  }
}
