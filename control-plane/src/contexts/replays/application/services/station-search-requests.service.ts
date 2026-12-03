import type {
  StationSearchAsk,
  StationSearchProgress,
  StationSearchRequest,
  StationSearchRequestOutcome,
  StationSearchRequestsPort,
  StationSearchWithdrawal,
} from '@replays/application/ports/station-search-requests.port';
import { SearchResultWording } from '@replays/application/rendering/search-result-notice';
import type { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { searchAskProgressOf } from '@replays/domain/services/search-ask-progress';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class StationSearchRequests implements StationSearchRequestsPort {
  constructor(
    private readonly tests: StationChangeTests,
    private readonly searches: SearchRepository,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async request(
    request: StationSearchRequest,
  ): Promise<StationSearchRequestOutcome> {
    const outcome = await this.tests.request({
      workspaceId: WorkspaceId.of(request.workspaceId),
      teamId: TeamId.of(request.teamId),
      lineId: LineId.of(request.lineId),
      stationId: StationId.of(request.stationId),
      requester:
        request.requester === null ? null : UserId.of(request.requester),
      mode: 'search',
      name: request.name,
      hypothesis: request.hypothesis,
      fields: {},
    });

    switch (outcome.outcome) {
      case 'started':
      case 'joined':
        return { outcome: outcome.outcome };
      case 'refused':
        return { outcome: 'refused', reason: outcome.reason };
      case 'invalid':
        return {
          outcome: 'refused',
          reason: outcome.problems.map((problem) => problem.reason).join('; '),
        };
    }
  }

  async progress(ask: StationSearchAsk): Promise<StationSearchProgress> {
    const workspaceId = WorkspaceId.of(ask.workspaceId);
    const progress = searchAskProgressOf(
      (await this.searches.ofStation(StationId.of(ask.stationId))).filter(
        (each) => each.workspaceId.equals(workspaceId),
      ),
      ask.name,
    );

    return progress.state === 'ended'
      ? {
          state: 'ended',
          reason: SearchResultWording.endedWithoutChange(progress.end),
        }
      : { state: progress.state };
  }

  async withdraw(withdrawal: StationSearchWithdrawal): Promise<void> {
    const workspaceId = WorkspaceId.of(withdrawal.workspaceId);
    const active = await this.searches.activeAtStation(
      StationId.of(withdrawal.stationId),
    );

    if (!active?.workspaceId.equals(workspaceId)) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const locked = await this.searches.locked(active.id);

      if (!locked) {
        return;
      }

      const withdrawn = locked.withdrawn(
        withdrawal.names,
        this.clock.now(),
        ChangeActor.spotlight(workspaceId),
      );

      if (withdrawn !== locked) {
        await this.searches.save(withdrawn);
      }
    });
  }
}
