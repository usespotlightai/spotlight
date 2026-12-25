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
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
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

// An image that an online host can start, and the harnesses it has.
interface StartableImage {
  readonly image: RunnerImage;
  readonly harnesses: readonly HarnessId[];
}

// The default image of one online host, as Runners decides it from what the host reports.
type DefaultImage =
  | { readonly state: 'ready'; readonly harnesses: readonly HarnessId[] }
  | { readonly state: 'unstartable'; readonly image: RunnerImage }
  | { readonly state: 'missing' }
  | { readonly state: 'unknown' };

// What the hosts of a pull pool or a trust can take. Hosts pull their runners, so Spotlight never chooses a host offer. Quiet is set while none of its hosts reports in, as Runners decides it.
export interface HostOffer extends Offer {
  readonly quiet: QuietHosts | null;
  // The images its online hosts report but none of them can start.
  readonly unstartable: readonly RunnerImage[];
  // The images that one of its online hosts can start, each with the harnesses that such a host has in it.
  readonly startable: readonly StartableImage[];
  readonly defaultImages: readonly DefaultImage[];
}

// Why work that names an image waits for hosts that are up: the image that an online host reports and no online host can start. The offers that the hosts belong to make no difference, and neither do hosts that are offline or have not looked at the image yet. Null while one can start it, or while none reports it.
const namedImageWait = (
  wanted: RunnerImage,
  offers: readonly HostOffer[],
): WaitCause | null =>
  offers.some((offer) =>
    offer.unstartable.some((each) => each.equals(wanted)),
  ) &&
  !offers.some((offer) =>
    offer.startable.some((each) => each.image.equals(wanted)),
  )
    ? WaitCauses.imageUnavailable(wanted)
    : null;

// Why work that names no image waits for hosts that are up. It runs the default image of whichever host takes it, so the offers that the hosts belong to make no difference. Null while a host has its default image ready, or while none is known not to start and one may still be on its way.
const defaultImageWait = (offers: readonly HostOffer[]): WaitCause | null => {
  const defaults = offers.flatMap((offer) => offer.defaultImages);

  if (defaults.some((each) => each.state === 'ready')) {
    return null;
  }

  const unstartable = defaults.find((each) => each.state === 'unstartable');

  if (unstartable) {
    return WaitCauses.imageUnavailable(unstartable.image);
  }

  return offers.some((offer) => offer.quiet === null) &&
    defaults.length > 0 &&
    defaults.every((each) => each.state === 'missing')
    ? WaitCauses.of('no-default-image')
    : null;
};

// The harnesses of the image that the work would run, for each online host or offer that can start it.
const harnessesFor = (
  wanted: RunnerImage | null,
  offers: readonly HostOffer[],
): readonly (readonly HarnessId[])[] =>
  offers.flatMap((offer) =>
    wanted
      ? offer.startable
          .filter((each) => each.image.equals(wanted))
          .map((each) => each.harnesses)
      : offer.defaultImages.flatMap((each) =>
          each.state === 'ready' ? [each.harnesses] : [],
        ),
  );

// Why a run waits for hosts that are up and can start its image: none of them has the run's harness in that image. Hosts that are offline or have not looked at the image yet make no difference. Null while one has it, while none can start the image, or for work that runs no harness.
const harnessWait = (
  wanted: RunnerImage | null,
  harness: HarnessId | null,
  offers: readonly HostOffer[],
): WaitCause | null => {
  const installed = harnessesFor(wanted, offers);

  return harness &&
    installed.length > 0 &&
    !installed.some((each) => each.some((one) => one.equals(harness)))
    ? WaitCauses.of('harness-unavailable')
    : null;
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

const withOneLess = <Left extends number | null>(
  rooms: ReadonlyMap<string, Left>,
  key: string,
): ReadonlyMap<string, Left | number> => {
  const left = rooms.get(key);

  return left === null || left === undefined
    ? rooms
    : new Map<string, Left | number>(rooms).set(key, Math.max(0, left - 1));
};

// How many more pieces of work a pool that is not ready for an image may be asked for now. A null image is the work that names none.
export interface ImageRoom {
  readonly pool: PoolId;
  readonly image: RunnerImage | null;
  readonly left: number;
}

const imageKeyOf = (pool: PoolId, image: RunnerImage | null): string =>
  JSON.stringify([pool.value, image?.value ?? null]);

// At most this many of the places that a workspace has in a tick go to work with an image that its pool was not ready for, so that many such images leave places for other work. Work that falls back to another pool keeps the place it has.
const MOST_ASKING_AGAIN = 10;

export class PoolRoom {
  private constructor(
    private readonly left: ReadonlyMap<string, number | null>,
    // Only the images with less room than their pool.
    private readonly leftForImage: ReadonlyMap<string, number>,
    private readonly askingAgainLeft: number,
  ) {}

  static of(
    rooms: readonly (readonly [PoolId, number | null])[],
    imageRooms: readonly ImageRoom[] = [],
  ): PoolRoom {
    return new PoolRoom(
      new Map(rooms.map(([pool, left]) => [pool.value, left])),
      new Map(
        imageRooms.map(({ pool, image, left }) => [
          imageKeyOf(pool, image),
          left,
        ]),
      ),
      MOST_ASKING_AGAIN,
    );
  }

  leftIn(pool: PoolId): number | null | undefined {
    return this.left.get(pool.value);
  }

  hasRoomIn(pool: PoolId, image: RunnerImage | null): boolean {
    const forImage = this.leftForImage.get(imageKeyOf(pool, image));

    return (
      roomy(this.leftIn(pool)) &&
      (forImage === undefined || (forImage > 0 && this.askingAgainLeft > 0))
    );
  }

  afterTaking(pool: PoolId, image: RunnerImage | null): PoolRoom {
    const key = imageKeyOf(pool, image);

    return new PoolRoom(
      withOneLess(this.left, pool.value),
      withOneLess(this.leftForImage, key),
      this.leftForImage.has(key)
        ? Math.max(0, this.askingAgainLeft - 1)
        : this.askingAgainLeft,
    );
  }

  get anyLeft(): boolean {
    return [...this.left.values()].some(roomy);
  }
}

// The platform pool takes work only when no other pool of the workspace and no host offer fits it. Work that a full pool, a pool that is not ready for its image, or the hosts of the workspace fit waits for them.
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

  return chosen.filter((offered) =>
    room.hasRoomIn(offered.pool, placement.image),
  );
};

// What keeps these hosts from the work now. Null while an online one can take it, or while Spotlight can't tell.
const hostsWait = (
  wanted: RunnerImage | null,
  harness: HarnessId | null,
  offers: readonly HostOffer[],
): WaitCause | null => {
  const imageWait = wanted
    ? namedImageWait(wanted, offers)
    : defaultImageWait(offers);
  const quiet = offers.flatMap((offer) => (offer.quiet ? [offer.quiet] : []));

  return (
    imageWait ??
    harnessWait(wanted, harness, offers) ??
    (quiet.length === offers.length
      ? WaitCauses.hostsOffline(togetherOf(quiet))
      : null)
  );
};

// What a workspace offers for its work: its pools, its hosts, and the platform pool while the operator has it disabled, which Spotlight asks for no runner. One value, so that a caller cannot leave the disabled one out.
interface WorkspaceOffers {
  readonly pools: readonly PoolOnOffer[];
  readonly hostOffers: readonly HostOffer[];
  readonly disabledPlatformPools: readonly Offer[];
}

// Why no pool takes the work now. A pool that is not ready for the work's image counts as full here. Where hosts fit it, they pull it. When none of them can take it now, the pools of the workspace's own that fit it are full, or, without such a pool, the reason is what keeps the hosts from it: none that is online can start its image or has a default image ready, none that can start its image has its harness in it, or all are offline. Where no host fits it, the pools that fit it are full, a pool could take it once the operator allows it, the disabled platform pool could take it once the operator enables it and allows it, a pool or host could take it if it kept the work's working copies, or no pool or host could take it at all.
export const waitReasonFor = (
  placement: RunnerPlacement,
  { pools, hostOffers, disabledPlatformPools }: WorkspaceOffers,
  needs: WorkNeeds,
): WaitCause => {
  const fits = (offer: Offer): boolean => poolFits(placement, offer, needs);
  const hosts = hostOffers.filter(fits);

  if (hosts.length > 0) {
    const hostsCannot = hostsWait(placement.image, needs.harness, hosts);

    if (!hostsCannot) {
      return WaitCauses.of('hosts-pull');
    }

    return pools.some((offer) => !offer.platform && fits(offer))
      ? WaitCauses.of('no-pool-has-room')
      : hostsCannot;
  }

  if (pools.some(fits)) {
    return WaitCauses.of('no-pool-has-room');
  }

  if (pools.some((offer) => offerCouldServe(placement, offer, needs))) {
    return WaitCauses.of('platform-pool-not-allowed');
  }

  if (
    disabledPlatformPools.some((offer) =>
      offerCouldServe(placement, offer, needs),
    )
  ) {
    return WaitCauses.of('platform-pool-disabled');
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
