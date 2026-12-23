import {
  type Offer,
  offerCouldServe,
  poolFits,
  type WorkNeeds,
} from '@runs/domain/services/pool-fit';
import {
  type QuietHosts,
  type WaitCause,
  WaitCauses,
} from '@runs/domain/value-objects/run-waiting';
import type { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';

export interface PoolOnOffer extends Offer {
  readonly pool: PoolId;
  readonly key: string;
  // Spotlight adds the platform pool to each workspace. It takes only work that no other pool or host of the workspace fits.
  readonly platform: boolean;
}

// The images that the online hosts of a host offer report but none of them can start. ByDefault names their default image when none of them can start that. LacksDefault is set when none of them reports a default image.
interface UnstartableImages {
  readonly images: readonly RunnerImage[];
  readonly byDefault: RunnerImage | null;
  readonly lacksDefault: boolean;
}

// What the hosts of a pull pool or a trust can take. Hosts pull their runners, so Spotlight never chooses a host offer. Quiet is set while none of its hosts reports in, as Runners decides it.
export interface HostOffer extends Offer {
  readonly quiet: QuietHosts | null;
  // The images its online hosts report but none of them can start.
  readonly unstartable: UnstartableImages;
}

// The image of the work that no online host of the offer can start, or null when one can or Spotlight can't tell. Work that names no image runs the host's default image.
const unstartableFor = (
  placement: RunnerPlacement,
  offer: HostOffer,
): RunnerImage | null => {
  const wanted = placement.image;

  return wanted
    ? (offer.unstartable.images.find((each) => each.equals(wanted)) ?? null)
    : offer.unstartable.byDefault;
};

// Whether no online host of the offers has a default image ready, for work that names no image. An offer whose hosts are quiet has none to ask.
const noDefaultImageIn = (offers: readonly HostOffer[]): boolean => {
  const online = offers
    .filter((offer) => offer.quiet === null)
    .map((offer) => offer.unstartable);

  return (
    online.some((each) => each.lacksDefault) &&
    online.every((each) => each.lacksDefault || each.byDefault !== null)
  );
};

const togetherOf = (quiet: readonly QuietHosts[]): QuietHosts => {
  const heard = quiet.flatMap((each) =>
    each.since ? [each.since.getTime()] : [],
  );

  return {
    hosts: [...new Set(quiet.flatMap((each) => each.hosts))],
    since: heard.length > 0 ? new Date(Math.max(...heard)) : null,
  };
};

// The workspace's own pools come first, by key. The platform pool comes last.
export const offerOrder = (one: PoolOnOffer, other: PoolOnOffer): number => {
  if (one.platform !== other.platform) {
    return one.platform ? 1 : -1;
  }

  return one.key < other.key ? -1 : one.key > other.key ? 1 : 0;
};

const roomy = (left: number | null | undefined): boolean =>
  left === null || (left ?? 0) > 0;

export class PoolRoom {
  private constructor(
    private readonly left: ReadonlyMap<string, number | null>,
  ) {}

  static of(rooms: readonly (readonly [PoolId, number | null])[]): PoolRoom {
    return new PoolRoom(
      new Map(rooms.map(([pool, left]) => [pool.value, left])),
    );
  }

  leftIn(pool: PoolId): number | null | undefined {
    return this.left.get(pool.value);
  }

  hasRoomIn(pool: PoolId): boolean {
    return roomy(this.leftIn(pool));
  }

  afterTaking(pool: PoolId): PoolRoom {
    const left = this.leftIn(pool);

    return left === null || left === undefined
      ? this
      : new PoolRoom(new Map(this.left).set(pool.value, Math.max(0, left - 1)));
  }

  get anyLeft(): boolean {
    return [...this.left.values()].some(roomy);
  }
}

// The platform pool takes work only when no other pool of the workspace and no host offer fits it. Work that a full pool or the hosts of the workspace fit waits for them.
export const poolChoiceFor = <Pool extends PoolOnOffer>(
  placement: RunnerPlacement,
  pools: readonly Pool[],
  hostOffers: readonly HostOffer[],
  room: PoolRoom,
  needs: WorkNeeds,
): readonly Pool[] => {
  const fitting = pools.filter((offered) =>
    poolFits(placement, offered, needs),
  );
  const owned = fitting.filter((offered) => !offered.platform);
  const hostsFit = hostOffers.some((offer) =>
    poolFits(placement, offer, needs),
  );
  const chosen =
    owned.length > 0 || hostsFit
      ? owned
      : fitting.filter((offered) => offered.platform);

  return chosen.filter((offered) => room.hasRoomIn(offered.pool));
};

// Why no pool takes the work now: hosts pull it, hosts would pull it but none of their online hosts can start its image and no pool of the workspace's own fits it, the work names no image and none of their online hosts has a default image ready and no pool of the workspace's own fits it, hosts would pull it but none of them reports in and no pool of the workspace's own fits it, the pools that fit it are full, a pool could take it once the operator allows it, a pool or host could take it if it kept the work's working copies, or no pool or host could take it at all.
export const waitReasonFor = (
  placement: RunnerPlacement,
  pools: readonly PoolOnOffer[],
  hostOffers: readonly HostOffer[],
  needs: WorkNeeds,
): WaitCause => {
  const fits = (offer: Offer): boolean => poolFits(placement, offer, needs);
  const hosts = hostOffers.filter(fits);

  if (hosts.length > 0) {
    const quiet = hosts.flatMap((offer) => (offer.quiet ? [offer.quiet] : []));
    const ownPoolFits = pools.some((offer) => !offer.platform && fits(offer));
    const unstartable = hosts.map((offer) => unstartableFor(placement, offer));
    const image = unstartable[0];

    if (!ownPoolFits && image && unstartable.every((each) => each !== null)) {
      return WaitCauses.imageUnavailable(image);
    }

    if (!ownPoolFits && !placement.image && noDefaultImageIn(hosts)) {
      return WaitCauses.of('no-default-image');
    }

    return quiet.length === hosts.length && !ownPoolFits
      ? WaitCauses.hostsOffline(togetherOf(quiet))
      : WaitCauses.of('hosts-pull');
  }

  if (pools.some(fits)) {
    return WaitCauses.of('no-pool-has-room');
  }

  if (pools.some((offer) => offerCouldServe(placement, offer, needs))) {
    return WaitCauses.of('platform-pool-not-allowed');
  }

  const anyStore = placement.keeping(WorkingCopyRequirement.any());

  return WaitCauses.of(
    [...pools, ...hostOffers].some((offer) =>
      offerCouldServe(anyStore, offer, needs),
    )
      ? 'no-pool-keeps-its-working-copies'
      : 'no-pool-matches',
  );
};
