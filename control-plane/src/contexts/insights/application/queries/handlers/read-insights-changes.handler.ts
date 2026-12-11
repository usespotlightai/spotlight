import type {
  ChangeMarkerDto,
  InsightsChangesDto,
} from '@insights/application/dto/insights-changes.dto';
import { periodOf } from '@insights/application/dto/insights.dto';
import type { InsightsReaderPort } from '@insights/application/ports/insights-reader.port';
import type { JudgeChangesPort } from '@insights/application/ports/judge-changes.port';
import type { WorkPort } from '@insights/application/ports/work.port';
import {
  type ConfigPair,
  configChangesOf,
  fingerprintsToRead,
} from '@insights/application/queries/config-changes';
import type { ReadInsightsChangesQuery } from '@insights/application/queries/read-insights-changes.query';
import type { TeamScopes } from '@insights/application/services/team-scopes.service';
import type { ChangeCounts } from '@insights/domain/services/before-after';
import { verdictsFrom } from '@insights/domain/services/change-verdict';
import { tallyOf } from '@insights/domain/services/run-tally';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

const pairOf = ({ marker }: ChangeCounts): ConfigPair => ({
  previous: marker.previousFingerprint,
  next: marker.fingerprint,
});

export class ReadInsightsChangesHandler implements QueryHandlerPort<
  ReadInsightsChangesQuery,
  InsightsChangesDto
> {
  constructor(
    private readonly scopes: TeamScopes,
    private readonly reader: InsightsReaderPort,
    private readonly work: WorkPort,
    private readonly judges: JudgeChangesPort,
  ) {}

  async execute(query: ReadInsightsChangesQuery): Promise<InsightsChangesDto> {
    try {
      const { access, period } = await this.scopes.scope(
        query.teamId,
        query.principal,
        query.period,
      );
      const changes = await this.reader.changeCounts({
        workspaceId: access.workspaceId,
        teamId: access.teamId,
        period,
      });
      const configs = configChangesOf(
        await this.work.configsInOrder(fingerprintsToRead(changes.map(pairOf))),
      );
      const markers: ChangeMarkerDto[] = changes.map((change) => {
        const { marker } = change;

        return {
          lineId: marker.lineId,
          stationId: marker.stationId,
          fingerprint: marker.fingerprint,
          previousFingerprint: marker.previousFingerprint,
          firstRunAt: marker.firstRunAt.toISOString(),
          runId: marker.runId,
          before: tallyOf(change.before.tally),
          after: tallyOf(change.after.tally),
          verdicts: verdictsFrom(change.before, change.after),
          changes: configs.between(pairOf(change)),
        };
      });

      const judgeChanges = await this.judges.appliedIn({
        workspaceId: access.workspaceId,
        teamId: access.teamId,
        ...period.current,
      });

      return {
        period: periodOf(period),
        markers,
        judgeChanges: judgeChanges.map((each) => ({
          ...each,
          appliedAt: each.appliedAt.toISOString(),
        })),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
