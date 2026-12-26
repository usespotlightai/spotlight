import {
  type HostOffer,
  offerOrder,
  PoolRoom,
  poolChoiceFor,
  waitReasonFor,
} from '@runs/domain/services/pool-choice';
import type { WorkNeeds } from '@runs/domain/services/pool-fit';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { describe, expect, it } from 'vitest';

const BURST = PoolId.of('burst');
const STEADY = PoolId.of('steady');
const SPARE = PoolId.of('spare');
const PLATFORM = PoolId.of('spotlight');

const CLAUDE = HarnessId.of('claude-code');
const CODEX = HarnessId.of('codex');

const RUN: WorkNeeds = {
  secrets: false,
  egress: false,
  reviewWork: false,
  harness: CLAUDE,
};
const SECRET_RUN: WorkNeeds = {
  secrets: true,
  egress: true,
  reviewWork: false,
  harness: CLAUDE,
};
const SANDBOX_SECRET_RUN: WorkNeeds = { ...SECRET_RUN, egress: false };
const CHECK: WorkNeeds = {
  secrets: false,
  egress: false,
  reviewWork: true,
  harness: null,
};

const aPool = (
  pool: PoolId,
  labels: string[] = [],
  egress = false,
  platform = false,
  allows = { allowsSecrets: true, allowsReviewWork: true },
) => ({
  pool,
  key: pool.value,
  labels: RunnerOffer.of(labels),
  egress,
  platform,
  images: null,
  ...allows,
});

const aPlatformPool = (
  labels: string[] = [],
  egress = false,
  allows = { allowsSecrets: true, allowsReviewWork: true },
) => aPool(PLATFORM, labels, egress, true, allows);

const REFUSING = { allowsSecrets: false, allowsReviewWork: false };

// What the online hosts of an offer say of their images.
type HostImages = Pick<
  HostOffer,
  'unstartable' | 'startable' | 'defaultImages'
>;

const READY: HostImages = {
  unstartable: [],
  startable: [],
  defaultImages: [{ state: 'ready', harnesses: [CLAUDE] }],
};

const NONE_ONLINE: HostImages = {
  unstartable: [],
  startable: [],
  defaultImages: [],
};

const hostsServing = (
  labels: string[],
  quiet: HostOffer['quiet'] = null,
  images: HostImages = quiet ? NONE_ONLINE : READY,
): HostOffer => ({
  labels: RunnerOffer.of(labels),
  egress: true,
  images: null,
  allowsSecrets: true,
  allowsReviewWork: true,
  quiet,
  ...images,
});

type WorkspaceOffers = Parameters<typeof waitReasonFor>[1];

const offersOf = (
  pools: WorkspaceOffers['pools'] = [],
  hostOffers: WorkspaceOffers['hostOffers'] = [],
  disabledPlatformPools: WorkspaceOffers['disabledPlatformPools'] = [],
): WorkspaceOffers => ({ pools, hostOffers, disabledPlatformPools });

const QUIET_SINCE = new Date('2026-11-27T20:00:00.000Z');

const POOLS = [aPool(BURST, ['gpu']), aPool(STEADY), aPool(SPARE)];

describe('poolChoiceFor', () => {
  it('offers the pools that could take the placement and have room, in the order given', () => {
    const room = PoolRoom.of([
      [BURST, 1],
      [STEADY, null],
      [SPARE, 0],
    ]);

    expect(
      poolChoiceFor(RunnerPlacement.anywhere(), POOLS, [], room, RUN).map(
        (each) => each.pool,
      ),
    ).toEqual([BURST, STEADY]);
    expect(
      poolChoiceFor(RunnerPlacement.of(['gpu']), POOLS, [], room, RUN).map(
        (each) => each.pool,
      ),
    ).toEqual([BURST]);
  });

  it('offers a run with injected secrets only the pools that name an egress', () => {
    const pools = [aPool(BURST), aPool(STEADY, [], true)];
    const room = PoolRoom.of([
      [BURST, null],
      [STEADY, null],
    ]);

    expect(
      poolChoiceFor(
        RunnerPlacement.anywhere(),
        pools,
        [],
        room,
        SECRET_RUN,
      ).map((each) => each.pool),
    ).toEqual([STEADY]);
    expect(
      poolChoiceFor(RunnerPlacement.anywhere(), pools, [], room, RUN).map(
        (each) => each.pool,
      ),
    ).toEqual([BURST, STEADY]);
  });

  it('offers the platform pool only work that no pool of the workspace fits', () => {
    const pools = [aPool(BURST, ['gpu']), aPlatformPool(['gpu', 'arm'])];
    const room = PoolRoom.of([
      [BURST, null],
      [PLATFORM, null],
    ]);

    expect(
      poolChoiceFor(RunnerPlacement.of(['gpu']), pools, [], room, RUN).map(
        (each) => each.pool,
      ),
    ).toEqual([BURST]);
    expect(
      poolChoiceFor(RunnerPlacement.of(['arm']), pools, [], room, RUN).map(
        (each) => each.pool,
      ),
    ).toEqual([PLATFORM]);
  });

  it('keeps work that a full pool of the workspace fits off the platform pool', () => {
    const pools = [aPool(BURST, ['gpu']), aPlatformPool(['gpu'])];
    const room = PoolRoom.of([
      [BURST, 0],
      [PLATFORM, null],
    ]);

    expect(
      poolChoiceFor(RunnerPlacement.of(['gpu']), pools, [], room, RUN),
    ).toEqual([]);
  });

  it('keeps work that the hosts of a pull pool or a trust fit off the platform pool', () => {
    const pools = [aPlatformPool(['gpu'])];
    const room = PoolRoom.of([[PLATFORM, null]]);

    expect(
      poolChoiceFor(
        RunnerPlacement.of(['gpu']),
        pools,
        [hostsServing(['gpu'])],
        room,
        RUN,
      ),
    ).toEqual([]);
    expect(
      poolChoiceFor(
        RunnerPlacement.anywhere(),
        pools,
        [hostsServing([])],
        room,
        SECRET_RUN,
      ),
    ).toEqual([]);
    expect(
      poolChoiceFor(
        RunnerPlacement.of(['gpu']),
        pools,
        [hostsServing(['arm'])],
        room,
        RUN,
      ).map((each) => each.pool),
    ).toEqual([PLATFORM]);
  });

  it('offers the platform pool a run with injected secrets that no egress pool of the workspace fits', () => {
    const pools = [aPool(BURST), aPlatformPool([], true)];
    const room = PoolRoom.of([
      [BURST, null],
      [PLATFORM, null],
    ]);

    expect(
      poolChoiceFor(
        RunnerPlacement.anywhere(),
        pools,
        [],
        room,
        SECRET_RUN,
      ).map((each) => each.pool),
    ).toEqual([PLATFORM]);
  });

  it('keeps secrets and review work off a platform pool that the operator does not allow them', () => {
    const refusing = [aPlatformPool([], true, REFUSING)];
    const room = PoolRoom.of([[PLATFORM, null]]);

    expect(
      poolChoiceFor(RunnerPlacement.anywhere(), refusing, [], room, SECRET_RUN),
    ).toEqual([]);
    expect(
      poolChoiceFor(RunnerPlacement.anywhere(), refusing, [], room, CHECK),
    ).toEqual([]);
    expect(
      poolChoiceFor(RunnerPlacement.anywhere(), refusing, [], room, RUN).map(
        (each) => each.pool,
      ),
    ).toEqual([PLATFORM]);
  });

  it('offers no pool whose room it was never told', () => {
    expect(
      poolChoiceFor(
        RunnerPlacement.anywhere(),
        POOLS,
        [],
        PoolRoom.of([]),
        RUN,
      ),
    ).toEqual([]);
  });
});

describe('offerOrder', () => {
  it('puts the pools of the workspace first, by key, and the platform pool last', () => {
    expect(
      [aPlatformPool(), aPool(STEADY), aPool(BURST)]
        .sort(offerOrder)
        .map((each) => each.pool),
    ).toEqual([BURST, STEADY, PLATFORM]);
  });
});

describe('PoolRoom', () => {
  it('takes one run of a bounded pool’s room, and leaves an unbounded pool’s alone', () => {
    const room = PoolRoom.of([
      [BURST, 1],
      [STEADY, null],
    ]);
    const taken = room.afterTaking(BURST, null).afterTaking(STEADY, null);

    expect(taken.leftIn(BURST)).toBe(0);
    expect(taken.leftIn(STEADY)).toBeNull();
    expect(room.leftIn(BURST)).toBe(1);
  });

  it('knows a pool by its id, not by the object naming it', () => {
    const room = PoolRoom.of([[BURST, 1]]);

    expect(room.hasRoomIn(PoolId.of('burst'), null)).toBe(true);
    expect(
      room.afterTaking(PoolId.of('burst'), null).hasRoomIn(BURST, null),
    ).toBe(false);
  });

  it('has no room for an image that the pool is not ready for, and room for any other image and for work that names none', () => {
    const widgets = RunnerImage.of('ghcr.io/acme/widgets:1');
    const gears = RunnerImage.of('ghcr.io/acme/gears:1');
    const room = PoolRoom.of(
      [
        [BURST, null],
        [STEADY, null],
      ],
      [{ pool: BURST, image: widgets, left: 0 }],
    );

    expect(room.hasRoomIn(BURST, widgets)).toBe(false);
    expect(room.hasRoomIn(BURST, gears)).toBe(true);
    expect(room.hasRoomIn(BURST, null)).toBe(true);
    expect(room.hasRoomIn(STEADY, widgets)).toBe(true);
    expect(room.anyLeft).toBe(true);
  });

  it('takes the room for an image apart from that for others, also for work that names none', () => {
    const widgets = RunnerImage.of('ghcr.io/acme/widgets:1');
    const room = PoolRoom.of(
      [[BURST, 5]],
      [
        { pool: BURST, image: widgets, left: 1 },
        { pool: BURST, image: null, left: 1 },
      ],
    );
    const taken = room.afterTaking(BURST, null);

    expect(taken.hasRoomIn(BURST, null)).toBe(false);
    expect(taken.hasRoomIn(BURST, widgets)).toBe(true);
    expect(taken.leftIn(BURST)).toBe(4);
  });

  it('has room for work of 10 images that ask again, and still for other work', () => {
    const images = Array.from({ length: 25 }, (_, at) =>
      RunnerImage.of(`ghcr.io/acme/widgets:${at}`),
    );
    const taken = images.slice(0, 10).reduce(
      (room, image) => room.afterTaking(BURST, image),
      PoolRoom.of(
        [[BURST, null]],
        images.map((image) => ({ pool: BURST, image, left: 1 })),
      ),
    );

    expect(images.some((image) => taken.hasRoomIn(BURST, image))).toBe(false);
    expect(taken.hasRoomIn(BURST, RunnerImage.of('ghcr.io/acme/gears:1'))).toBe(
      true,
    );
    expect(taken.hasRoomIn(BURST, null)).toBe(true);
  });

  it('has room for work that asks again, however much other work is placed', () => {
    const widgets = RunnerImage.of('ghcr.io/acme/widgets:1');
    const gears = RunnerImage.of('ghcr.io/acme/gears:1');
    const taken = Array.from({ length: 10 }).reduce<PoolRoom>(
      (room) => room.afterTaking(BURST, gears),
      PoolRoom.of([[BURST, null]], [{ pool: BURST, image: widgets, left: 1 }]),
    );

    expect(taken.hasRoomIn(BURST, widgets)).toBe(true);
  });

  it('has no room for a ready image in a full pool', () => {
    const widgets = RunnerImage.of('ghcr.io/acme/widgets:1');

    expect(
      PoolRoom.of(
        [[BURST, 0]],
        [{ pool: BURST, image: widgets, left: 1 }],
      ).hasRoomIn(BURST, widgets),
    ).toBe(false);
  });

  it('finds room while some pool is unbounded or has runs to spare, the platform pool too', () => {
    expect(PoolRoom.of([[BURST, 0]]).anyLeft).toBe(false);
    expect(
      PoolRoom.of([
        [BURST, 0],
        [STEADY, null],
      ]).anyLeft,
    ).toBe(true);
    expect(
      PoolRoom.of([
        [BURST, 0],
        [PLATFORM, null],
      ]).anyLeft,
    ).toBe(true);
    expect(PoolRoom.of([[BURST, 2]]).anyLeft).toBe(true);
  });
});

describe('waitReasonFor', () => {
  it('says the work waits for a person when every host offer that fits it has no host that reports in, naming the hosts', () => {
    expect(
      waitReasonFor(
        RunnerPlacement.of(['gpu']),
        offersOf(
          [aPlatformPool(['gpu'])],
          [
            hostsServing(['gpu'], { hosts: ['dev-host'], since: QUIET_SINCE }),
            hostsServing(['gpu'], { hosts: [], since: null }),
            hostsServing(['arm'], null),
          ],
        ),
        RUN,
      ),
    ).toEqual({
      reason: 'hosts-offline',
      quiet: { hosts: ['dev-host'], since: QUIET_SINCE },
      image: null,
    });
  });

  it('says hosts pull the work while one host offer that fits it reports in', () => {
    const offline = hostsServing(['gpu'], {
      hosts: ['dev-host'],
      since: QUIET_SINCE,
    });

    expect(
      waitReasonFor(
        RunnerPlacement.of(['gpu']),
        offersOf([], [offline, hostsServing(['gpu'])]),
        RUN,
      ),
    ).toEqual({ reason: 'hosts-pull', quiet: null, image: null });
  });

  it('says the pools are full when a pool of its own fits the work and no online host can take it', () => {
    const local = RunnerImage.of('spotlight-runner:local');
    const full = { reason: 'no-pool-has-room', quiet: null, image: null };
    const besideFullPool = (
      host: HostOffer,
      image: RunnerImage | null = null,
    ) =>
      waitReasonFor(
        RunnerPlacement.of(['gpu']).in(image),
        offersOf([aPool(BURST, ['gpu']), aPlatformPool(['gpu'])], [host]),
        RUN,
      );
    const cannot = hostsServing(['gpu'], null, {
      unstartable: [local],
      startable: [],
      defaultImages: [{ state: 'unstartable', image: local }],
    });

    expect(
      besideFullPool(
        hostsServing(['gpu'], { hosts: ['dev-host'], since: QUIET_SINCE }),
      ),
    ).toEqual(full);
    expect(besideFullPool(cannot)).toEqual(full);
    expect(besideFullPool(cannot, local)).toEqual(full);
    expect(
      besideFullPool(
        hostsServing(['gpu'], null, {
          unstartable: [],
          startable: [],
          defaultImages: [{ state: 'missing' }],
        }),
      ),
    ).toEqual(full);
    expect(besideFullPool(hostsServing(['gpu']))).toEqual({
      reason: 'hosts-pull',
      quiet: null,
      image: null,
    });
  });

  it('names the image when no online host of any host offer that fits the work can start it (R11-P2-54)', () => {
    const local = RunnerImage.of('spotlight-runner:local');
    const other = RunnerImage.of('ghcr.io/acme/runner:main');
    const cannot: HostImages = {
      unstartable: [local, other],
      startable: [],
      defaultImages: [{ state: 'unstartable', image: local }],
    };

    expect(
      waitReasonFor(
        RunnerPlacement.of(['gpu']).in(other),
        offersOf([], [hostsServing(['gpu'], null, cannot)]),
        RUN,
      ),
    ).toEqual({ reason: 'image-unavailable', quiet: null, image: other });
    expect(
      waitReasonFor(
        RunnerPlacement.of(['gpu']),
        offersOf(
          [],
          [hostsServing(['gpu'], { hosts: [], since: null }, cannot)],
        ),
        RUN,
      ),
    ).toEqual({ reason: 'image-unavailable', quiet: null, image: local });
  });

  it('names no image while one host offer that fits the work can start it', () => {
    const local = RunnerImage.of('spotlight-runner:local');
    const cannot: HostImages = {
      unstartable: [local],
      startable: [],
      defaultImages: [{ state: 'unstartable', image: local }],
    };

    expect(
      waitReasonFor(
        RunnerPlacement.of(['gpu']),
        offersOf(
          [],
          [hostsServing(['gpu'], null, cannot), hostsServing(['gpu'])],
        ),
        RUN,
      ),
    ).toEqual({ reason: 'hosts-pull', quiet: null, image: null });
    expect(
      waitReasonFor(
        RunnerPlacement.of(['gpu']).in(RunnerImage.of('other:1')),
        offersOf([], [hostsServing(['gpu'], null, cannot)]),
        RUN,
      ),
    ).toEqual({ reason: 'hosts-pull', quiet: null, image: null });
  });

  it('names the image also next to hosts that are offline or have not looked at it yet', () => {
    const next = RunnerImage.of('ghcr.io/acme/runner:next');
    const cannot = hostsServing(['gpu'], null, {
      ...READY,
      unstartable: [next],
    });
    const reasonNextTo = (other: HostOffer) =>
      waitReasonFor(
        RunnerPlacement.of(['gpu']).in(next),
        offersOf([], [cannot, other]),
        RUN,
      );
    const unavailable = {
      reason: 'image-unavailable',
      quiet: null,
      image: next,
    };

    expect(
      reasonNextTo(hostsServing(['gpu'], { hosts: [], since: null })),
    ).toEqual(unavailable);
    expect(reasonNextTo(hostsServing(['gpu']))).toEqual(unavailable);
    expect(
      reasonNextTo(
        hostsServing(['gpu'], null, {
          ...READY,
          startable: [{ image: next, harnesses: [CLAUDE] }],
        }),
      ),
    ).toEqual({ reason: 'hosts-pull', quiet: null, image: null });
  });

  describe('for work that names no image, while no online host reports a default image', () => {
    const local = RunnerImage.of('spotlight-runner:local');
    const lacking: HostImages = {
      unstartable: [],
      startable: [],
      defaultImages: [{ state: 'missing' }],
    };
    const quiet = { hosts: ['old-host'], since: QUIET_SINCE };
    const reasonFor = (
      hosts: readonly HostOffer[],
      pools: WorkspaceOffers['pools'] = [],
      placement = RunnerPlacement.of(['gpu']),
    ) => waitReasonFor(placement, offersOf(pools, hosts), RUN);

    it('says so, also next to hosts that are offline', () => {
      const noDefaultImage = {
        reason: 'no-default-image',
        quiet: null,
        image: null,
      };
      const lacks = hostsServing(['gpu'], null, lacking);

      expect(reasonFor([lacks])).toEqual(noDefaultImage);
      expect(reasonFor([lacks], [aPlatformPool(['gpu'])])).toEqual(
        noDefaultImage,
      );
      expect(reasonFor([hostsServing(['gpu'], quiet), lacks])).toEqual(
        noDefaultImage,
      );
      expect(reasonFor([hostsServing(['arm']), lacks])).toEqual(noDefaultImage);
    });

    it('says the hosts pull the work when it names an image or another online host has a default', () => {
      const lacks = hostsServing(['gpu'], null, lacking);
      const hostsPull = { reason: 'hosts-pull', quiet: null, image: null };

      expect(
        reasonFor([lacks], [], RunnerPlacement.of(['gpu']).in(local)),
      ).toEqual(hostsPull);
      expect(reasonFor([lacks, hostsServing(['gpu'])])).toEqual(hostsPull);
    });

    it('gives the same reason whether the hosts share one offer or have one each', () => {
      const ready = { state: 'ready', harnesses: [CLAUDE] } as const;
      const missing = { state: 'missing' } as const;
      const unknown = { state: 'unknown' } as const;
      const unstartable = { state: 'unstartable', image: local } as const;
      const pull = { reason: 'hosts-pull', quiet: null, image: null };
      const lacks = { reason: 'no-default-image', quiet: null, image: null };
      const cannot = { reason: 'image-unavailable', quiet: null, image: local };

      for (const [one, other, expected] of [
        [missing, missing, lacks],
        [missing, ready, pull],
        [missing, unknown, pull],
        [missing, unstartable, cannot],
        [unstartable, unknown, cannot],
        [unstartable, ready, pull],
        [unknown, unknown, pull],
      ] as const) {
        const offerOf = (
          ...defaultImages: HostImages['defaultImages']
        ): HostOffer =>
          hostsServing(['gpu'], null, {
            unstartable: [],
            startable: [],
            defaultImages,
          });

        expect(reasonFor([offerOf(one, other)])).toEqual(expected);
        expect(reasonFor([offerOf(one), offerOf(other)])).toEqual(expected);
        expect(reasonFor([offerOf(other), offerOf(one)])).toEqual(expected);
      }
    });

    it('still says the hosts are offline when none of them takes work now', () => {
      expect(reasonFor([hostsServing(['gpu'], quiet, lacking)])).toEqual({
        reason: 'hosts-offline',
        quiet,
        image: null,
      });
    });
  });

  describe('for a run whose harness the online hosts lack', () => {
    const local = RunnerImage.of('spotlight-runner:local');
    const next = RunnerImage.of('ghcr.io/acme/runner:next');
    const quiet = { hosts: ['old-host'], since: QUIET_SINCE };
    const lacks = { reason: 'harness-unavailable', quiet: null, image: null };
    const pull = { reason: 'hosts-pull', quiet: null, image: null };
    const starting = (...startable: HostImages['startable']): HostOffer =>
      hostsServing(['gpu'], null, {
        unstartable: [],
        startable,
        defaultImages: [{ state: 'missing' }],
      });
    const byDefault = (
      ...defaultImages: HostImages['defaultImages']
    ): HostOffer =>
      hostsServing(['gpu'], null, {
        unstartable: [],
        startable: [],
        defaultImages,
      });
    const reasonFor = (
      image: RunnerImage | null,
      hosts: readonly HostOffer[],
      pools: WorkspaceOffers['pools'] = [],
      needs = RUN,
    ) =>
      waitReasonFor(
        RunnerPlacement.of(['gpu']).in(image),
        offersOf(pools, hosts),
        needs,
      );

    it('says so when no online host that can start the named image has the harness in it', () => {
      const without = starting({ image: next, harnesses: [CODEX] });

      expect(reasonFor(next, [without])).toEqual(lacks);
      expect(
        reasonFor(next, [starting({ image: next, harnesses: [] })]),
      ).toEqual(lacks);
      expect(reasonFor(next, [without, hostsServing(['gpu'], quiet)])).toEqual(
        lacks,
      );
      expect(reasonFor(next, [without], [aPlatformPool(['gpu'])])).toEqual(
        lacks,
      );
      expect(
        reasonFor(next, [
          without,
          starting({ image: next, harnesses: [CODEX, CLAUDE] }),
        ]),
      ).toEqual(pull);
    });

    it('looks at the harnesses of the image the run names, not at those of another image', () => {
      expect(
        reasonFor(next, [
          starting(
            { image: next, harnesses: [CODEX] },
            { image: local, harnesses: [CLAUDE] },
          ),
        ]),
      ).toEqual(lacks);
      expect(
        reasonFor(next, [starting({ image: local, harnesses: [CODEX] })]),
      ).toEqual(pull);
    });

    it('says so when no default image that is ready has the harness', () => {
      const without = { state: 'ready', harnesses: [CODEX] } as const;
      const having = { state: 'ready', harnesses: [CLAUDE] } as const;

      expect(reasonFor(null, [byDefault(without)])).toEqual(lacks);
      expect(
        reasonFor(null, [byDefault({ state: 'ready', harnesses: [] })]),
      ).toEqual(lacks);
      expect(
        reasonFor(null, [byDefault(without, { state: 'unknown' })]),
      ).toEqual(lacks);
      expect(
        reasonFor(null, [
          hostsServing(['gpu'], null, {
            unstartable: [],
            startable: [{ image: local, harnesses: [CLAUDE] }],
            defaultImages: [without],
          }),
        ]),
      ).toEqual(lacks);
      expect(reasonFor(null, [byDefault(without, having)])).toEqual(pull);
      expect(reasonFor(null, [byDefault(without), byDefault(having)])).toEqual(
        pull,
      );
    });

    it('says so also when the online host has no harness at all, and that the hosts are offline when none is online', () => {
      expect(
        reasonFor(null, [
          hostsServing(['gpu'], quiet, {
            unstartable: [],
            startable: [],
            defaultImages: [{ state: 'ready', harnesses: [] }],
          }),
        ]),
      ).toEqual(lacks);
      expect(reasonFor(next, [hostsServing(['gpu'], quiet)])).toEqual({
        reason: 'hosts-offline',
        quiet,
        image: null,
      });
    });

    it('says the pools are full when a pool of its own fits the run', () => {
      expect(
        reasonFor(
          null,
          [byDefault({ state: 'ready', harnesses: [CODEX] })],
          [aPool(BURST, ['gpu'])],
        ),
      ).toEqual({ reason: 'no-pool-has-room', quiet: null, image: null });
    });

    it('never says so of a check or a diff, which run no harness', () => {
      expect(
        reasonFor(
          null,
          [byDefault({ state: 'ready', harnesses: [] })],
          [],
          CHECK,
        ),
      ).toEqual(pull);
    });
  });

  it('says the hosts pull work that they fit', () => {
    expect(
      waitReasonFor(
        RunnerPlacement.of(['gpu']),
        offersOf([], [hostsServing(['gpu'])]),
        RUN,
      ),
    ).toEqual({ reason: 'hosts-pull', quiet: null, image: null });
  });

  it('says the pools are full when a pool fits the work', () => {
    expect(
      waitReasonFor(
        RunnerPlacement.of(['gpu']),
        offersOf([aPool(BURST, ['gpu'])]),
        RUN,
      ),
    ).toEqual({ reason: 'no-pool-has-room', quiet: null, image: null });
  });

  it('says the operator does not allow the platform pool the work when only that keeps it off', () => {
    const refusing = [aPlatformPool([], true, REFUSING)];

    expect(
      waitReasonFor(RunnerPlacement.anywhere(), offersOf(refusing), SECRET_RUN),
    ).toEqual({
      reason: 'platform-pool-not-allowed',
      quiet: null,
      image: null,
    });
    expect(
      waitReasonFor(RunnerPlacement.anywhere(), offersOf(refusing), CHECK),
    ).toEqual({
      reason: 'platform-pool-not-allowed',
      quiet: null,
      image: null,
    });
  });

  it('says the operator does not allow it when the platform pool names no egress and the run only has real values in its sandbox', () => {
    const refusing = [aPlatformPool([], false, REFUSING)];

    expect(
      waitReasonFor(
        RunnerPlacement.anywhere(),
        offersOf(refusing),
        SANDBOX_SECRET_RUN,
      ).reason,
    ).toBe('platform-pool-not-allowed');
    expect(
      waitReasonFor(RunnerPlacement.anywhere(), offersOf(refusing), SECRET_RUN)
        .reason,
    ).toBe('no-pool-matches');
  });

  describe('while the platform pool of the workspace is disabled', () => {
    const waitOf = (
      off: ReturnType<typeof aPlatformPool>,
      needs: WorkNeeds = RUN,
      placement = RunnerPlacement.of(['gpu']),
      pools: WorkspaceOffers['pools'] = [],
      hosts: readonly HostOffer[] = [],
    ) => waitReasonFor(placement, offersOf(pools, hosts, [off]), needs);

    it('says so when only that pool could take the work, also when the operator allows it no such work', () => {
      const off = aPlatformPool(['gpu'], true, REFUSING);

      for (const needs of [RUN, SECRET_RUN, SANDBOX_SECRET_RUN, CHECK]) {
        expect(waitOf(off, needs)).toEqual({
          reason: 'platform-pool-disabled',
          quiet: null,
          image: null,
        });
      }
    });

    it('still says no pool matches when that pool lacks the labels, the image or the egress of the work', () => {
      const off = aPlatformPool(['gpu']);
      const image = RunnerImage.of('ghcr.io/acme/widgets:1');
      const other = RunnerImage.of('ghcr.io/acme/widgets:2');

      expect(waitOf(off, RUN, RunnerPlacement.of(['arm'])).reason).toBe(
        'no-pool-matches',
      );
      expect(
        waitReasonFor(
          RunnerPlacement.of(['gpu']).in(other),
          offersOf([], [], [{ ...off, images: [image] }]),
          RUN,
        ).reason,
      ).toBe('no-pool-matches');
      expect(waitOf(off, SECRET_RUN).reason).toBe('no-pool-matches');
      expect(waitOf(off, SANDBOX_SECRET_RUN).reason).toBe(
        'platform-pool-disabled',
      );
    });

    it('says what a pool or the hosts that fit the work wait for instead', () => {
      const off = aPlatformPool(['gpu']);
      const placement = RunnerPlacement.of(['gpu']);

      expect(waitOf(off, RUN, placement, [aPool(BURST, ['gpu'])]).reason).toBe(
        'no-pool-has-room',
      );
      expect(
        waitOf(off, RUN, placement, [], [hostsServing(['gpu'])]).reason,
      ).toBe('hosts-pull');
      expect(
        waitOf(
          off,
          RUN,
          placement,
          [],
          [hostsServing(['gpu'], { hosts: ['build-box'], since: QUIET_SINCE })],
        ).reason,
      ).toBe('hosts-offline');
    });

    it('says so before it says that a pool keeps its working copies elsewhere', () => {
      const keepsElsewhere = {
        ...aPool(BURST),
        labels: RunnerOffer.of(['gpu']).keeping(
          WorkingCopyStoreName.of('pando-eu'),
        ),
      };
      const placement = RunnerPlacement.of(['gpu']).keeping(
        WorkingCopyRequirement.spotlight(),
      );

      expect(
        waitReasonFor(placement, offersOf([keepsElsewhere]), RUN).reason,
      ).toBe('no-pool-keeps-its-working-copies');
      expect(
        waitOf(aPlatformPool(['gpu']), RUN, placement, [keepsElsewhere]).reason,
      ).toBe('platform-pool-disabled');
    });
  });

  it('says no pool matches when no pool or host could take the work at all', () => {
    expect(
      waitReasonFor(
        RunnerPlacement.of(['vpc-internal']),
        offersOf(
          [aPool(BURST, ['gpu']), aPlatformPool([], true, REFUSING)],
          [hostsServing(['arm'])],
        ),
        RUN,
      ),
    ).toEqual({ reason: 'no-pool-matches', quiet: null, image: null });
    expect(
      waitReasonFor(
        RunnerPlacement.anywhere(),
        offersOf([aPool(BURST)]),
        SECRET_RUN,
      ),
    ).toEqual({ reason: 'no-pool-matches', quiet: null, image: null });
  });

  it('says no pool keeps its working copies when a pool or host could take the work but keeps them elsewhere', () => {
    const PANDO = WorkingCopyStoreName.of('pando-eu');
    const inPando = RunnerPlacement.of(['gpu']).keeping(
      WorkingCopyRequirement.in(PANDO),
    );

    expect(
      waitReasonFor(
        inPando,
        offersOf([aPool(BURST, ['gpu'])], [hostsServing(['gpu'])]),
        RUN,
      ),
    ).toEqual({
      reason: 'no-pool-keeps-its-working-copies',
      quiet: null,
      image: null,
    });
    expect(
      waitReasonFor(
        inPando,
        offersOf(
          [],
          [
            {
              ...hostsServing(['gpu']),
              labels: RunnerOffer.of(['gpu']).keeping(PANDO),
            },
          ],
        ),
        RUN,
      ),
    ).toEqual({ reason: 'hosts-pull', quiet: null, image: null });
    expect(
      waitReasonFor(
        RunnerPlacement.of(['arm']).keeping(WorkingCopyRequirement.in(PANDO)),
        offersOf([aPool(BURST, ['gpu'])]),
        RUN,
      ),
    ).toEqual({ reason: 'no-pool-matches', quiet: null, image: null });
  });
});
