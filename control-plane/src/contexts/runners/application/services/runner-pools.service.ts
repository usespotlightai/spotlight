import type { PlatformSetup } from '@runners/application/ports/platform-setup.port';
import type { RunnerAuthenticatorPort } from '@runners/application/ports/runner-authenticator.port';
import type {
  ImageRoomAtWork,
  OfferAtWork,
  OffersAtWork,
  PoolAtWork,
  RunnerPoolsPort,
} from '@runners/application/ports/runner-pools.port';
import type { SandboxPlacementsPort } from '@runners/application/ports/sandbox-placements.port';
import type { FullPools } from '@runners/application/services/full-pools';
import { occupancyOf } from '@runners/application/services/pool-occupancy';
import type { UnreadyImages } from '@runners/application/services/unready-images';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import { HostOutages } from '@runners/domain/services/host-outages';
import { StartableImages } from '@runners/domain/services/startable-images';
import { UnstartableImages } from '@runners/domain/services/unstartable-images';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import type { PoolOccupancy } from '@runners/domain/value-objects/pool-occupancy.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class RunnerPools implements RunnerPoolsPort {
  constructor(
    private readonly pools: RunnerPoolRepository,
    private readonly trusts: RunnerTrustRepository,
    private readonly runners: RunnerRepository,
    private readonly placements: SandboxPlacementsPort,
    private readonly authenticator: RunnerAuthenticatorPort,
    private readonly setup: Pick<
      PlatformSetup,
      'platformEgressSet' | 'platformPoolSet' | 'platformImages'
    >,
    private readonly hosts: RunnerHostRepository,
    private readonly clock: ClockPort,
    private readonly fullPools: FullPools,
    private readonly unreadyImages: UnreadyImages,
  ) {}

  async pulledWith(
    token: string | undefined,
    poolId: string,
  ): Promise<PoolAtWork | null> {
    const authenticated = await this.authenticator.authenticate({
      bearer: token,
      trust: undefined,
    });

    if (authenticated?.source.kind !== 'pool') {
      return null;
    }

    const id = PoolId.of(authenticated.source.id);
    const pool = id.equals(PoolId.of(poolId))
      ? await this.pools.find(id)
      : null;

    return pool ? this.atWork(pool) : null;
  }

  async offersIn(workspaceIds: readonly WorkspaceId[]): Promise<OffersAtWork> {
    const [pools, trusts, hosts] = await Promise.all([
      this.pools.inWorkspaces(workspaceIds),
      this.trusts.inWorkspaces(workspaceIds),
      this.hosts.inWorkspaces(workspaceIds),
    ]);
    const now = this.clock.now();

    return {
      pools: pools
        .filter((pool) => pool.canProvision(this.setup.platformPoolSet))
        .map((pool) => this.atWork(pool)),
      disabledPlatformPools: pools
        .filter((pool) =>
          pool.provisionsOnceEnabled(this.setup.platformPoolSet),
        )
        .map((pool) => this.offerOf(pool)),
      hostOffers: [
        ...pools.filter((pool) => pool.acceptsPullToken),
        ...trusts,
      ].map((source) => {
        const ofSource = hosts.filter((host) =>
          host.hasSource(CredentialSource.ofId(source.id)),
        );

        return {
          workspaceId: source.workspaceId,
          labels: source.offer,
          egress: true,
          images: null,
          allowsSecrets: true,
          allowsReviewWork: true,
          quiet: HostOutages.quietOf(ofSource, now),
          unstartable: UnstartableImages.of(ofSource, now),
          startable: StartableImages.of(ofSource, now),
          defaultImages: ofSource
            .filter((host) => host.isOnlineAt(now))
            .map((host) => host.report.defaultImage),
        };
      }),
    };
  }

  async running(poolId: string, now: Date): Promise<number> {
    return (await this.occupancyOf(PoolId.of(poolId), now)).runners;
  }

  async roomIn(poolId: string, now: Date): Promise<number | null> {
    // A push pool that answered 429 has no room until its wait is over, so its work waits as it would at its run limit.
    if (this.fullPools.holds(poolId, now)) {
      return 0;
    }

    const id = PoolId.of(poolId);
    const pool = await this.pools.find(id);

    return pool ? pool.roomFor(await this.occupancyOf(id, now)) : 0;
  }

  imageRoomsIn(poolId: string, now: Date): readonly ImageRoomAtWork[] {
    return this.unreadyImages.roomsIn(poolId, now);
  }

  private occupancyOf(id: PoolId, now: Date): Promise<PoolOccupancy> {
    return occupancyOf(this.runners, this.placements, id, now);
  }

  private atWork(pool: RunnerPool): PoolAtWork {
    return {
      ...this.offerOf(pool),
      poolId: pool.id.value,
      key: pool.key.value,
      platform: pool.isPlatform,
    };
  }

  private offerOf(pool: RunnerPool): OfferAtWork {
    return {
      workspaceId: pool.workspaceId,
      labels: pool.offer,
      egress: pool.offersEgress(this.setup.platformEgressSet),
      images: pool.isPlatform ? this.setup.platformImages : null,
      allowsSecrets: pool.allowsSecrets,
      allowsReviewWork: pool.allowsReviewWork,
    };
  }
}
