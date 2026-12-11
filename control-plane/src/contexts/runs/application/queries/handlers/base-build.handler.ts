import type { RunnerAuthenticatorPort } from '@runners/application/ports/runner-authenticator.port';
import type { FoundBaseBuildDto } from '@runs/application/dto/base-build.dto';
import type { BaseBuildOrdersPort } from '@runs/application/ports/base-build-orders.port';
import type { BaseBuildQuery } from '@runs/application/queries/host.queries';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class BaseBuildHandler implements QueryHandlerPort<
  BaseBuildQuery,
  FoundBaseBuildDto
> {
  constructor(
    private readonly authenticator: RunnerAuthenticatorPort,
    private readonly builds: BaseBuildOrdersPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(query: BaseBuildQuery): Promise<FoundBaseBuildDto> {
    try {
      const authenticated = await this.authenticator.authenticate(
        query.credential,
      );

      if (!authenticated) {
        return { outcome: 'unauthorized' };
      }

      const build = await this.builds.find(
        query.buildId,
        authenticated.source,
        this.clock.now(),
      );

      return build ? { outcome: 'found', build } : { outcome: 'unknown' };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
