import type {
  ConfigChangeVerdictAsk,
  ConfigChangeVerdictDto,
  ConfigChangeVerdictsPort,
} from '@insights/application/ports/config-change-verdicts.port';
import type { ConfigChangeOutcomeRepository } from '@insights/domain/repositories/config-change-outcome.repository';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// The outcome of the change the pull request made at the station: the first one that took effect there.
export class ConfigChangeVerdicts implements ConfigChangeVerdictsPort {
  constructor(private readonly outcomes: ConfigChangeOutcomeRepository) {}

  async ofPullRequest(
    ask: ConfigChangeVerdictAsk,
  ): Promise<ConfigChangeVerdictDto> {
    const outcome = (
      await this.outcomes.linkedTo(
        WorkspaceId.of(ask.workspaceId),
        PullRequestUrl.of(ask.pullRequest),
      )
    ).find((each) => each.station.stationId.value === ask.stationId);

    if (!outcome) {
      return { state: 'unknown' };
    }

    const { stage } = outcome;

    switch (stage.kind) {
      case 'collecting':
        return { state: 'measuring' };
      case 'superseded':
        return { state: 'superseded' };
      case 'closed': {
        const compared = stage.measures.filter((each) => each.verdict !== null);
        const worse = compared.filter((each) => each.verdict === 'worse');
        const read = worse.length > 0 ? worse : compared;

        if (read.length === 0) {
          return { state: 'uncompared' };
        }

        return {
          state: 'measured',
          worseOn: worse.map((each) => each.measure),
          runsBefore: Math.min(...read.map((each) => each.runsBefore)),
          runsAfter: Math.min(...read.map((each) => each.runsAfter)),
        };
      }
    }
  }
}
