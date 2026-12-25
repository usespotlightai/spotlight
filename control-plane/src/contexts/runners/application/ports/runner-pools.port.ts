import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import type { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const RUNNER_POOLS = Symbol('RUNNER_POOLS');

// What a pool, or the hosts of a pull pool or a trust, can take.
export interface OfferAtWork {
  readonly workspaceId: WorkspaceId;
  readonly labels: RunnerOffer;
  // It can send the traffic of a run through an egress, which injects the run's secrets.
  readonly egress: boolean;
  // The images it runs. Null: any image, as for every pool of the workspace.
  readonly images: readonly RunnerImage[] | null;
  // The operator allows it runs that use secrets. Only the platform pool can refuse them.
  readonly allowsSecrets: boolean;
  // The operator allows it checks and diffs. Only the platform pool can refuse them.
  readonly allowsReviewWork: boolean;
}

export interface PoolAtWork extends OfferAtWork {
  readonly poolId: string;
  readonly key: string;
  // Spotlight adds the platform pool to each workspace with the provisioner of the deployment.
  readonly platform: boolean;
}

// The hosts of a pull pool or a trust while none of them reports in now. Runners decides it from their heartbeats.
interface QuietHostsAtWork {
  // The names of the hosts that can take work.
  readonly hosts: readonly string[];
  // When Spotlight last heard from one of them, or null when none is left to hear from.
  readonly since: Date | null;
}

// An image that an online host can start, and the harnesses that such a host has in it.
interface StartableImageAtWork {
  readonly image: RunnerImage;
  readonly harnesses: readonly HarnessId[];
}

// The default image of one online host, which work that names no image runs: ready to start, with the harnesses it has; one the host can't start; missing, when it can start other images but has no default; or unknown, when it reports no default and no image it can start.
type DefaultImageAtWork =
  | { readonly state: 'ready'; readonly harnesses: readonly HarnessId[] }
  | { readonly state: 'unstartable'; readonly image: RunnerImage }
  | { readonly state: 'missing' }
  | { readonly state: 'unknown' };

// What the hosts of a pull pool or a trust can take. It names no pool, because Spotlight asks no host for a runner. A host injects secrets through its own egress.
export interface HostOfferAtWork extends OfferAtWork {
  // Set while no host of the pool or trust reports in: its work waits for a person.
  readonly quiet: QuietHostsAtWork | null;
  // The images that its online hosts report but none of them can start, so that work for such an image says why it waits (R11-P2-54).
  readonly unstartable: readonly RunnerImage[];
  // The images that one of its online hosts can start, so that work for one of them waits its turn, or says that none has its harness.
  readonly startable: readonly StartableImageAtWork[];
  // The default image of each of its online hosts.
  readonly defaultImages: readonly DefaultImageAtWork[];
}

// How many more pieces of work that name this image, or that name none when it is null, a push pool may be asked for now, after it said that it is not ready for them.
export interface ImageRoomAtWork {
  readonly image: RunnerImage | null;
  readonly left: number;
}

export interface OffersAtWork {
  readonly pools: readonly PoolAtWork[];
  readonly hostOffers: readonly HostOfferAtWork[];
  // What the platform pools that the operator disabled could take, so that work that only such a pool could take says so. They name no pool, because Spotlight asks them for no runner. Empty while the deployment sets no platform provisioner.
  readonly disabledPlatformPools: readonly OfferAtWork[];
}

export interface RunnerPoolsPort {
  pulledWith(
    token: string | undefined,
    poolId: string,
  ): Promise<PoolAtWork | null>;

  // The pools of these workspaces that Spotlight can ask for runners now, and what their hosts can take, so that such work stays off the platform pool.
  offersIn(workspaceIds: readonly WorkspaceId[]): Promise<OffersAtWork>;

  running(poolId: string, now: Date): Promise<number>;

  roomIn(poolId: string, now: Date): Promise<number | null>;

  // The images with less room than the pool has. Any other image has the room of the pool.
  imageRoomsIn(poolId: string, now: Date): readonly ImageRoomAtWork[];
}
