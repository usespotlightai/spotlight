import type {
  RunnerEgressPort,
  SharedEgressAuthentication,
} from '@runners/application/ports/runner-egress.port';
import type { EgressActiveRunsDto } from '@runs/application/dto/egress-authorization.dto';
import type { ReviewWorkPort } from '@runs/application/ports/review-work.port';
import type { ActiveRunsQuery } from '@runs/application/queries/egress.queries';
import type { EgressSecretFetches } from '@runs/application/services/egress-secret-fetches.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { ReviewWorkId } from '@shared-kernel/domain/value-objects/review-work-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export const MAX_RUNS_AT_ONCE = 500;

export class ActiveRunsHandler implements QueryHandlerPort<
  ActiveRunsQuery,
  EgressActiveRunsDto
> {
  constructor(
    private readonly egress: RunnerEgressPort,
    private readonly fetches: EgressSecretFetches,
    private readonly reviewWork: ReviewWorkPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(query: ActiveRunsQuery): Promise<EgressActiveRunsDto> {
    try {
      const shared = await this.egress.sharedWith(query.token);

      if (!shared) {
        return { outcome: 'unauthorized' };
      }

      if (query.proxyCredentials.length > MAX_RUNS_AT_ONCE) {
        return { outcome: 'too-many', max: MAX_RUNS_AT_ONCE };
      }

      const active: string[] = [];

      for (const credential of new Set(query.proxyCredentials)) {
        const authorized = await this.egress.authorizeRunner(
          shared,
          credential,
          this.clock.now(),
        );

        if (authorized && (await this.isStillActive(authorized))) {
          active.push(credential);
        }
      }

      return { outcome: 'checked', active };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async isStillActive(
    authorized: SharedEgressAuthentication,
  ): Promise<boolean> {
    if (!authorized.work) {
      return true;
    }

    if (authorized.work.kind !== 'run') {
      return this.reviewWork.isLeasedBy(
        {
          kind: authorized.work.kind,
          id: ReviewWorkId.of(authorized.work.id),
        },
        RunnerId.of(authorized.runnerId),
        this.clock.now(),
      );
    }

    const runner = RunnerId.of(authorized.runnerId);
    const leased = await this.fetches.leasedBy(
      RunId.of(authorized.work.id),
      runner,
      authorized.workspaceId,
    );

    // Egress drops the secrets of a run that this answer leaves out, and authorizes and fetches again at the next request.
    return (
      leased !== null && (await this.fetches.mayKeepSecrets(leased, runner))
    );
  }
}
