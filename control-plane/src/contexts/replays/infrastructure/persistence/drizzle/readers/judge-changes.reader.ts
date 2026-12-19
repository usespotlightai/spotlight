import type {
  JudgeChange,
  JudgeChangesPort,
} from '@insights/application/ports/judge-changes.port';
import type { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { judgeChangeResultOf } from '@replays/domain/services/judge-change-result';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import {
  configPullRequest,
  judgeProposal,
} from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, gte, isNotNull, lt } from 'drizzle-orm';

/** The judge proposals merged and applied in a window, each with the re-judging that proved it as its result; a draft a person took has none (R11-P2-93). */
export class DrizzleJudgeChanges implements JudgeChangesPort {
  constructor(
    private readonly context: DrizzleContext,
    private readonly standard: CalibrationStandard,
  ) {}

  async appliedIn(scope: {
    readonly workspaceId: WorkspaceId;
    readonly teamId: TeamId;
    readonly from: Date;
    readonly to: Date;
  }): Promise<readonly JudgeChange[]> {
    const rows = await this.context.db
      .select({
        lineId: configPullRequest.lineId,
        stationId: configPullRequest.stationId,
        appliedAt: configPullRequest.appliedAt,
        url: configPullRequest.url,
        origin: judgeProposal.origin,
        before: judgeProposal.before,
        after: judgeProposal.after,
      })
      .from(configPullRequest)
      .innerJoin(
        judgeProposal,
        eq(judgeProposal.id, configPullRequest.judgeProposalId),
      )
      .where(
        and(
          eq(configPullRequest.workspaceId, scope.workspaceId.value),
          eq(configPullRequest.teamId, scope.teamId.value),
          eq(configPullRequest.state, 'merged'),
          isNotNull(configPullRequest.appliedAt),
          gte(configPullRequest.appliedAt, scope.from),
          lt(configPullRequest.appliedAt, scope.to),
        ),
      )
      .orderBy(asc(configPullRequest.appliedAt), asc(configPullRequest.id));

    return rows.flatMap(
      ({ appliedAt, origin, before, after, url, ...row }): JudgeChange[] => {
        if (!appliedAt) {
          return [];
        }
        if (origin === 'draft') {
          return [
            {
              ...row,
              appliedAt,
              pullRequest: url,
              proven: false,
              readings: [],
            },
          ];
        }

        return after
          ? [
              {
                ...row,
                appliedAt,
                pullRequest: url,
                proven: true,
                readings: judgeChangeResultOf(
                  figuresOf(before),
                  figuresOf(after),
                  this.standard,
                ),
              },
            ]
          : [];
      },
    );
  }
}
