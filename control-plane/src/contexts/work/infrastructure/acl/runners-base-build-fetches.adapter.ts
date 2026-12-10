import type { BaseBuildsPort } from '@runners/application/ports/base-builds.port';
import type { RunnerAuthenticatorPort } from '@runners/application/ports/runner-authenticator.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  BaseBuildFetch,
  BaseBuildFetchesPort,
  HostCredential,
} from '@work/application/ports/base-build-fetches.port';

export class RunnersBaseBuildFetches implements BaseBuildFetchesPort {
  constructor(
    private readonly authenticator: RunnerAuthenticatorPort,
    private readonly builds: BaseBuildsPort,
    private readonly clock: ClockPort,
  ) {}

  async fetching(
    credential: HostCredential,
    buildId: string,
  ): Promise<BaseBuildFetch> {
    const host = await this.authenticator.authenticate(credential);

    if (!host) {
      return { kind: 'unauthorized' };
    }

    const build = await this.builds.fetching(
      buildId,
      host.source,
      this.clock.now(),
    );

    return build
      ? {
          kind: 'fetching',
          workspaceId: WorkspaceId.of(build.workspaceId),
          lineId: LineId.of(build.lineId),
          repositories: build.repositories.map((each) => Repository.of(each)),
        }
      : { kind: 'unknown' };
  }
}
