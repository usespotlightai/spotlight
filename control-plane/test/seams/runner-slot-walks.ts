// The runners and sandboxes of one pool on one host, as claims, runs and drains come and go: the walks that the slot
// oracles take, the model of who holds a slot after each step, and the driver that takes the same steps with real ones.
//
// The model counts by place: each sandbox on the host is one, and a runner in no sandbox is one of its own. Every time
// is in milliseconds since the start.
import { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import {
  aPullPool,
  hashOf,
  HOST_ID,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import { Runner } from '@runners/domain/aggregates/runner.aggregate';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { tokenHashOf } from '@runners/domain/aggregates/sandbox.fake-spec';
import { HostSlotHolders } from '@runners/domain/services/host-slot-holders';
import { WarmSlots } from '@runners/domain/services/warm-slots';
import { BootId } from '@runners/domain/value-objects/boot-id.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostReport } from '@runners/domain/value-objects/host-report.vo';
import { LeaseHolder } from '@runners/domain/value-objects/lease-holder.vo';
import { PoolOccupancy } from '@runners/domain/value-objects/pool-occupancy.vo';
import { RunnerWork } from '@runners/domain/value-objects/runner-work.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { SandboxReport } from '@runners/domain/value-objects/sandbox-report.vo';
import { WarmPart } from '@runners/domain/value-objects/warm-part.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';

import { walksFrom } from './walks';

// ---- The steps ----

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const TIME_TO_CLAIM = MINUTE;
const RUN_SILENT_FOR = 3 * MINUTE;
const EDITOR_LEASE = 2 * MINUTE;

const PASSES = {
  'a second passes': SECOND,
  // The runners at work say that they are there. A claim that waits has had its time.
  'two minutes pass': 2 * MINUTE,
  // No runner says anything.
  'three silent minutes pass': RUN_SILENT_FOR,
} as const;

type Pass = keyof typeof PASSES;

// The place of a sandbox among those on the host.
type Which = 1 | 2 | 3;

type Alone =
  | Pass
  | 'a runner asks and starts a run'
  | 'a runner asks and waits'
  | 'a runner asks and starts a warm sandbox'
  | 'a runner in no sandbox leaves'
  | 'a queued run waits';

type InSandbox =
  | 'a runner enters'
  | 'its runner takes a run'
  | 'its runner leaves'
  | 'its run ends'
  | 'an editor opens'
  | 'it drains'
  | 'its host drops'
  | 'its host stops reporting';

export type Step =
  | { readonly does: Alone }
  | { readonly does: InSandbox; readonly sandbox: Which };

const WHICH: readonly Which[] = [1, 2, 3];

const alone = (...all: readonly Alone[]): readonly Step[] =>
  all.map((does) => ({ does }));

const inEach = (...all: readonly InSandbox[]): readonly Step[] =>
  all.flatMap((does) => WHICH.map((sandbox): Step => ({ does, sandbox })));

// What changes how many slots are taken.
const COUNTING: readonly Step[] = [
  ...alone(
    'a runner asks and starts a run',
    'a runner asks and waits',
    'a runner asks and starts a warm sandbox',
    'a runner in no sandbox leaves',
    'two minutes pass',
    'three silent minutes pass',
  ),
  ...inEach(
    'a runner enters',
    'its runner takes a run',
    'its runner leaves',
    'its run ends',
    'it drains',
    'its host drops',
    'its host stops reporting',
  ),
];

// What changes which sandbox is the oldest, idle the longest, or free to drain.
const AGEING: readonly Step[] = [
  ...alone(
    'a runner asks and starts a warm sandbox',
    'a runner asks and starts a run',
    'a second passes',
    'two minutes pass',
  ),
  ...inEach(
    'its run ends',
    'an editor opens',
    'it drains',
    'its host stops reporting',
  ),
];

const nameOf = (step: Step): string => Object.values(step).join(' ');

const isPass = (does: Step['does']): does is Pass => does in PASSES;

// ---- The model ----

interface Place {
  readonly id: string;
  readonly warm: boolean;
  readonly stage: 'requested' | 'open' | 'draining';
  readonly run: string | null;
  readonly startedAt: number;
  readonly idleSince: number;
  readonly reported: boolean;
  readonly editorAt: number | null;
}

interface Worker {
  readonly id: string;
  readonly enters: string | null;
  readonly run: string | null;
  // It counts as gone from then on, unless it says something before.
  readonly until: number;
}

interface World {
  readonly capacity: number;
  readonly maxRuns: number;
  readonly now: number;
  readonly next: number;
  readonly places: readonly Place[];
  readonly runners: readonly Worker[];
}

interface Start {
  readonly capacity: number;
  readonly maxRuns: number;
  // How many warm sandboxes wait for a host.
  readonly requested: number;
}

const begun = ({ capacity, maxRuns, requested }: Start): World => ({
  capacity,
  maxRuns,
  now: 0,
  next: requested + 1,
  places: Array.from({ length: requested }, (_, at) => ({
    id: `sandbox_${at + 1}`,
    warm: true,
    stage: 'requested',
    run: null,
    startedAt: 0,
    idleSince: 0,
    reported: true,
    editorAt: null,
  })),
  runners: [],
});

const onHost = ({ places }: World): readonly Place[] =>
  places.filter((each) => each.stage !== 'requested');

const inside = ({ runners }: World, { id }: Place): readonly Worker[] =>
  runners.filter((each) => each.enters === id);

// Those that entered no sandbox, or one that is gone.
const outside = (world: World): readonly Worker[] =>
  world.runners.filter(
    ({ enters }) => !onHost(world).some(({ id }) => id === enters),
  );

const poolSlots = (world: World): number =>
  onHost(world).reduce(
    (sum, place) =>
      sum + Math.max(inside(world, place).length, place.run === null ? 1 : 0),
    outside(world).length,
  );

// An idle sandbox holds its slot for whoever waits in it. A runner that waits outside any holds none yet.
const hostHolders = (world: World): readonly string[] =>
  [
    ...outside(world)
      .filter(({ enters, run }) => enters !== null || run !== null)
      .map(({ id }) => id),
    ...onHost(world).flatMap((place) => {
      const all = inside(world, place);
      const holders =
        place.run === null ? all.filter(({ run }) => run !== null) : all;

      return place.run === null && holders.length === 0
        ? [place.id]
        : holders.map(({ id }) => id);
    }),
  ].sort();

const takesARun = ({ stage, run, reported }: Place): boolean =>
  stage === 'open' && run === null && reported;

const changed = (world: World, { id }: Place, part: Partial<Place>): World => ({
  ...world,
  places: world.places.map((each) =>
    each.id === id ? { ...each, ...part } : each,
  ),
});

const without = (world: World, runner: Worker): World => ({
  ...world,
  runners: world.runners.filter((each) => each !== runner),
});

const working = (world: World, runner: Worker, run: string): World => ({
  ...world,
  next: world.next + 1,
  runners: world.runners.map((each) =>
    each === runner
      ? { ...each, run, until: world.now + RUN_SILENT_FOR }
      : each,
  ),
});

type Answer = 'done' | 'the pool is full' | 'it takes no run' | 'nothing';

interface Told {
  readonly answer: Answer;
  readonly world: World;
}

// The runner that asks, if the pool still has a slot for all once it is in.
const admitted = (
  world: World,
  into: Place | null,
): { readonly world: World; readonly runner: Worker } | null => {
  const runner: Worker = {
    id: `runner_${world.next}`,
    enters: into?.id ?? null,
    run: null,
    until: world.now + TIME_TO_CLAIM,
  };
  const next = {
    ...world,
    next: world.next + 1,
    runners: [...world.runners, runner],
  };

  return poolSlots(next) <= world.maxRuns ? { world: next, runner } : null;
};

const firstBy = (
  places: readonly Place[],
  ...times: readonly ((place: Place) => number)[]
): Place | null =>
  places.reduce<Place | null>((first, each) => {
    const decides =
      first && times.map((of) => of(each) - of(first)).find((by) => by !== 0);

    // Of two alike, the one with the lesser name.
    return first === null || (decides ?? (each.id < first.id ? -1 : 1)) < 0
      ? each
      : first;
  }, null);

const drainedForAQueuedRun = (world: World): Place | null => {
  const all = onHost(world);

  if (
    hostHolders(world).length < world.capacity ||
    all.some(({ stage }) => stage === 'draining')
  ) {
    return null;
  }

  const free = all.filter(takesARun);

  return (
    firstBy(
      free.filter(({ warm }) => warm),
      (each) => each.startedAt,
    ) ??
    firstBy(
      free.filter(
        ({ warm, editorAt }) =>
          !warm && (editorAt === null || world.now - editorAt >= EDITOR_LEASE),
      ),
      (each) => each.idleSince,
      (each) => each.startedAt,
    )
  );
};

const passed = (world: World, pass: Pass): World => {
  const now = world.now + PASSES[pass];
  const alive = world.runners.filter(({ until }) => now < until);

  return {
    ...world,
    now,
    runners:
      pass === 'two minutes pass'
        ? alive.map((each) =>
            each.run === null ? each : { ...each, until: now + RUN_SILENT_FOR },
          )
        : alive,
  };
};

const done = (world: World): Told => ({ answer: 'done', world });

const stepped = (world: World, step: Step): Told => {
  const { now, next } = world;
  const nothing: Told = { answer: 'nothing', world };
  const full: Told = { answer: 'the pool is full', world };

  if (isPass(step.does)) {
    return done(passed(world, step.does));
  }

  if (!('sandbox' in step)) {
    return aloneStepped(world, step.does);
  }

  const place = onHost(world).find((_, at) => at === step.sandbox - 1);

  if (!place) {
    return nothing;
  }

  const waiting = inside(world, place).find(({ run }) => run === null);

  switch (step.does) {
    case 'a runner enters': {
      if (!takesARun(place)) {
        return { answer: 'it takes no run', world };
      }

      const entered = admitted(world, place);

      return entered ? done(entered.world) : full;
    }
    case 'its runner takes a run': {
      if (!waiting) {
        return nothing;
      }

      const run = `run_${next}`;

      return takesARun(place)
        ? done(
            changed(working(world, waiting, run), place, { run, warm: false }),
          )
        : { answer: 'it takes no run', world: without(world, waiting) };
    }
    case 'its runner leaves':
      return waiting ? done(without(world, waiting)) : nothing;
    case 'its run ends': {
      const { run } = place;

      return run === null
        ? nothing
        : done(
            changed(
              {
                ...world,
                runners: world.runners.filter((each) => each.run !== run),
              },
              place,
              { run: null, idleSince: now },
            ),
          );
    }
    case 'an editor opens':
      return place.stage === 'open' && !place.warm
        ? done(changed(world, place, { editorAt: now }))
        : nothing;
    case 'it drains':
      return place.stage === 'open'
        ? done(changed(world, place, { stage: 'draining', warm: false }))
        : nothing;
    case 'its host drops':
      return done({
        ...world,
        places: world.places.filter((each) => each !== place),
      });
    case 'its host stops reporting':
      return done(changed(world, place, { reported: false }));
  }
};

const aloneStepped = (world: World, does: Exclude<Alone, Pass>): Told => {
  const { now, next, capacity } = world;
  const nothing: Told = { answer: 'nothing', world };
  const full: Told = { answer: 'the pool is full', world };
  const fresh = {
    startedAt: now,
    idleSince: now,
    reported: true,
    editorAt: null,
  };

  switch (does) {
    case 'a runner asks and starts a run': {
      const asked = admitted(world, null);

      if (!asked) {
        return full;
      }

      const run = `run_${next + 1}`;
      const at = working(asked.world, asked.runner, run);

      return done({
        ...at,
        next: at.next + 1,
        places: [
          ...at.places,
          {
            ...fresh,
            id: `sandbox_${at.next}`,
            warm: false,
            stage: 'open',
            run,
          },
        ],
      });
    }
    case 'a runner asks and waits': {
      const asked = admitted(world, null);

      return asked ? done(asked.world) : full;
    }
    case 'a runner asks and starts a warm sandbox': {
      const asked = admitted(world, null);

      if (!asked) {
        return full;
      }

      const requested = world.places.find(({ stage }) => stage === 'requested');
      const left = without(asked.world, asked.runner);

      // One slot for the sandbox, and one more must stay free.
      return requested && hostHolders(world).length + 2 <= capacity
        ? done(
            changed(left, requested, {
              stage: 'open',
              startedAt: now,
              idleSince: now,
            }),
          )
        : { answer: 'nothing', world: left };
    }
    case 'a runner in no sandbox leaves': {
      const waiting = world.runners.find(
        ({ enters, run }) => enters === null && run === null,
      );

      return waiting ? done(without(world, waiting)) : nothing;
    }
    case 'a queued run waits': {
      const chosen = drainedForAQueuedRun(world);

      return chosen
        ? done(changed(world, chosen, { stage: 'draining', warm: false }))
        : nothing;
    }
  }
};

// What the slots look like: who is where, and who holds the slots of the host.
interface Shown {
  readonly sandboxes: Readonly<
    Record<
      string,
      {
        readonly warm: boolean;
        readonly stage: string;
        readonly runs: readonly string[];
      }
    >
  >;
  readonly runners: Readonly<
    Record<
      string,
      { readonly enters: string | null; readonly run: string | null }
    >
  >;
  readonly poolSlots: number;
  readonly hostSlots: number;
  readonly hostHolders: readonly string[];
  readonly free: number;
}

type After = Shown & { readonly answer: Answer };

const shown = (world: World): Shown => ({
  sandboxes: Object.fromEntries(
    world.places.map(({ id, warm, stage, run }) => [
      id,
      { warm, stage, runs: run === null ? [] : [run] },
    ]),
  ),
  runners: Object.fromEntries(
    world.runners.map(({ id, enters, run }) => [id, { enters, run }]),
  ),
  poolSlots: poolSlots(world),
  hostSlots: hostHolders(world).length,
  hostHolders: hostHolders(world),
  free: Math.max(0, world.capacity - hostHolders(world).length),
});

// ---- The histories ----

interface History {
  readonly start: Start;
  readonly steps: readonly Step[];
}

const MOST_RUNNERS = 3;

// The last step of a walk is what a law is about, and `apart` says which states before it the law tells apart.
interface About {
  readonly steps: readonly Step[];
  readonly last: readonly Step[];
  // All that decides what the next steps do.
  readonly facts: (world: World) => unknown;
  // The most sandboxes on the host at once.
  readonly places: number;
  readonly starts: readonly Start[];
  readonly apart: (world: World) => unknown;
}

const countsOf = (world: World, place: Place) => {
  const all = inside(world, place);

  return [
    place.run !== null,
    all.length,
    all.filter(({ run }) => run !== null).length,
  ];
};

const outsideOf = (world: World) => [
  outside(world).filter(({ run }) => run !== null).length,
  outside(world).filter(({ enters, run }) => enters === null && run === null)
    .length,
  outside(world).filter(({ enters, run }) => enters !== null && run === null)
    .length,
];

const inAnyOrder = (all: readonly unknown[]): readonly string[] =>
  all.map((each) => JSON.stringify(each)).sort();

// How many of them it comes after.
const rankIn = (
  places: readonly Place[],
  place: Place,
  of: (each: Place) => number,
): number => places.filter((each) => of(each) < of(place)).length;

const opens = ({ stage, reported }: Place): boolean =>
  stage === 'open' && reported;

const counts = (world: World): unknown => [
  outsideOf(world),
  world.places.length - onHost(world).length,
  inAnyOrder(onHost(world).map((each) => [opens(each), countsOf(world, each)])),
];

const editorStays = ({ now }: World, { editorAt }: Place): boolean =>
  editorAt !== null && now - editorAt < EDITOR_LEASE;

const ages = (world: World): unknown => {
  const open = onHost(world).filter(opens);

  return [
    hostHolders(world).length,
    world.places.map((each) =>
      open.includes(each)
        ? [
            each.warm,
            each.run !== null,
            editorStays(world, each),
            rankIn(open, each, ({ startedAt }) => startedAt),
            // Of one that a run holds, it says nothing.
            each.run === null &&
              rankIn(
                open.filter(({ run }) => run === null),
                each,
                ({ idleSince }) => idleSince,
              ),
          ]
        : [each.stage, each.run !== null],
    ),
  ];
};

export const ADMITTING: About = {
  steps: COUNTING,
  places: 3,
  facts: counts,
  last: [
    ...alone('a runner asks and starts a run', 'a runner asks and waits'),
    ...inEach('a runner enters'),
  ],
  starts: [1, 2, 3, 4].map((maxRuns) => ({
    capacity: 4,
    maxRuns,
    requested: 2,
  })),
  apart: (world) => [
    outsideOf(world),
    inAnyOrder(
      onHost(world).map((each) => [takesARun(each), countsOf(world, each)]),
    ),
  ],
};

export const STARTING_WARM: About = {
  steps: COUNTING,
  places: 3,
  facts: counts,
  last: alone('a runner asks and starts a warm sandbox'),
  starts: [
    ...[1, 2, 3, 4].map((capacity) => ({ capacity, maxRuns: 6, requested: 2 })),
    { capacity: 4, maxRuns: 2, requested: 2 },
    { capacity: 4, maxRuns: 6, requested: 0 },
  ],
  apart: (world) => [
    outsideOf(world),
    inAnyOrder(onHost(world).map((each) => countsOf(world, each))),
    world.places.filter(({ stage }) => stage === 'requested').length,
  ],
};

export const DRAINING: About = {
  steps: AGEING,
  places: 3,
  facts: ages,
  last: alone('a queued run waits'),
  starts: [1, 2, 3].map((capacity) => ({
    capacity,
    maxRuns: 6,
    requested: 2,
  })),
  apart: (world) => {
    const free = onHost(world).filter(takesARun);

    return [
      hostHolders(world).length < world.capacity,
      onHost(world).map((each) =>
        takesARun(each)
          ? [
              each.warm,
              editorStays(world, each),
              rankIn(free, each, ({ startedAt }) => startedAt),
              each.warm || rankIn(free, each, ({ idleSince }) => idleSince),
            ]
          : [each.stage, each.run !== null],
      ),
    ];
  },
};

// Which are warm, with who is in each.
const warmth = (world: World): readonly string[] =>
  inAnyOrder(
    onHost(world).map((each) => [
      each.warm,
      takesARun(each),
      countsOf(world, each),
    ]),
  );

export const WORKING: About = {
  steps: COUNTING,
  places: 2,
  facts: (world) => [counts(world), warmth(world)],
  last: inEach('its runner takes a run', 'its runner leaves', 'its run ends'),
  starts: [{ capacity: 4, maxRuns: 6, requested: 2 }],
  apart: (world) => [outsideOf(world), warmth(world)],
};

export const historiesOf = ({
  steps: all,
  places,
  facts,
  last,
  starts,
  apart,
}: About): readonly History[] =>
  starts.flatMap((start) =>
    walksFrom<World, Step>({
      start: begun(start),
      steps: all,
      after: (world, step) => {
        const next = stepped(world, step).world;

        return onHost(next).length > places ||
          next.runners.length > MOST_RUNNERS
          ? null
          : next;
      },
      facts,
      apart,
    }).flatMap(({ steps, state }) =>
      last
        .filter(
          (step) =>
            !('sandbox' in step) || onHost(state).length >= step.sandbox,
        )
        .map((step) => ({ start, steps: [...steps, step] })),
    ),
  );

export const labelOf = ({ start, steps }: History): string =>
  `${start.capacity} on the host, ${start.maxRuns} in the pool, ${start.requested} warm requested: ${steps.map(nameOf).join('; ')}`;

// The answer to each step, and who holds what after it.
export const expectedOf = ({ start, steps }: History): readonly After[] => {
  let world = begun(start);

  return steps.map((step) => {
    const told = stepped(world, step);

    world = told.world;

    return { answer: told.answer, ...shown(world) };
  });
};

// ---- The driver ----

const START = new Date('2026-11-20T09:00:00.000Z');
const LINE = LineId.of('line_1');
const SETUP = 'setup_1';

const WARM = WarmPart.of({
  lineId: LINE,
  placement: RunnerPlacement.of(['gpu']),
  checkouts: [{ path: 'widgets', setup: 'npm ci' }],
  fingerprint: SETUP,
});

// Asks the real rules what the model works out, and keeps what they answer.
class Floor {
  private now = START;
  private next = 1;
  private sandboxes: readonly Sandbox[];
  private runners: readonly Runner[] = [];
  private readonly unreported = new Set<string>();
  private readonly pool;
  private readonly capacity: number;

  constructor({ capacity, maxRuns, requested }: Start) {
    this.capacity = capacity;
    this.pool = aPullPool({ maxRuns, labels: ['gpu', 'linux'] });
    this.sandboxes = Array.from({ length: requested }, () =>
      Sandbox.requestWarm({
        id: SandboxId.of(this.named('sandbox')),
        workspaceId: this.pool.workspaceId,
        warm: WARM,
        at: this.now,
      }),
    );
  }

  private named(kind: 'runner' | 'run' | 'sandbox'): string {
    const name = `${kind}_${this.next}`;

    this.next += 1;

    return name;
  }

  private get alive(): readonly Runner[] {
    return this.runners.filter((each) => each.isAlive(this.now));
  }

  private get onHost(): readonly Sandbox[] {
    return this.sandboxes.filter((each) => each.isLive && each.isOn(HOST_ID));
  }

  private get idle(): readonly SandboxId[] {
    return this.onHost.filter((each) => each.isIdle).map((each) => each.id);
  }

  private get host(): RunnerHost {
    return RunnerHost.fromHeartbeat({
      id: HOST_ID,
      workspaceId: this.pool.workspaceId,
      source: CredentialSource.ofId(this.pool.id),
      bootId: BootId.of('boot_1'),
      report: HostReport.of({
        name: 'build-box',
        release: '0.9.0',
        containerRuntime: 'docker',
        capacity: this.capacity,
        running: [],
        images: [],
      }),
      sandboxes: SandboxReport.of({
        sandboxes: this.onHost
          .map((each) => each.id.value)
          .filter((id) => !this.unreported.has(id)),
        stopping: false,
      }),
      at: this.now,
    });
  }

  private get holders(): HostSlotHolders {
    return HostSlotHolders.on(HOST_ID, this.alive, this.idle, this.now);
  }

  private get occupancy(): PoolOccupancy {
    return PoolOccupancy.of({
      runners: this.alive.length,
      entered: this.alive.flatMap((each) => (each.enters ? [each.enters] : [])),
      idleSandboxes: this.idle,
    });
  }

  private admitted(into: Sandbox | null): Runner | null {
    const { occupancy } = this;
    const room = this.pool.capacity(
      'pull',
      into ? occupancy.entering(into.id) : occupancy,
    );

    if (room !== 'open') {
      return null;
    }

    const runner = Runner.start({
      id: RunnerId.of(this.named('runner')),
      through: this.pool,
      host: HOST_ID,
      enters: into?.id ?? null,
      tokenHash: hashOf('b'),
      egressTokenHash: hashOf('e'),
      proxyCredentialHash: null,
      installed: [],
      running: null,
      at: this.now,
      claimBy: new Date(this.now.getTime() + TIME_TO_CLAIM),
    });

    this.runners = [...this.runners, runner];

    return runner;
  }

  private keep(changed: Sandbox | Runner): void {
    if (changed instanceof Sandbox) {
      this.sandboxes = this.sandboxes.map((each) =>
        each.id.equals(changed.id) ? changed : each,
      );
    } else {
      this.runners = this.runners
        .map((each) => (each.id.equals(changed.id) ? changed : each))
        .filter((each) => !each.isDiscarded);
    }
  }

  // Whether the sandbox is another one after the step.
  private revised(before: Sandbox, after: Sandbox): Answer {
    this.keep(after);

    return after === before ? 'nothing' : 'done';
  }

  private leaves(runner: Runner | undefined): Answer {
    if (!runner) {
      return 'nothing';
    }
    this.keep(runner.release(this.now));

    return 'done';
  }

  private passes(pass: Pass): Answer {
    this.now = new Date(this.now.getTime() + PASSES[pass]);

    if (pass === 'two minutes pass') {
      this.runners = this.runners.map((each) =>
        each.work !== null && each.isAlive(this.now)
          ? each.heartbeat(this.now)
          : each,
      );
    }

    return 'done';
  }

  take(step: Step): Answer {
    if (isPass(step.does)) {
      return this.passes(step.does);
    }

    if (!('sandbox' in step)) {
      return this.takeAlone(step.does);
    }

    const sandbox = this.onHost.find((_, at) => at === step.sandbox - 1);

    return sandbox ? this.takeIn(sandbox, step.does) : 'nothing';
  }

  private takeAlone(does: Exclude<Alone, Pass>): Answer {
    switch (does) {
      case 'a runner asks and starts a run': {
        const runner = this.admitted(null);

        if (!runner) {
          return 'the pool is full';
        }

        const run = this.named('run');
        const id = this.named('sandbox');

        this.keep(runner.claim(RunnerWork.run(run), this.now));
        this.sandboxes = [
          ...this.sandboxes,
          Sandbox.startForRun({
            id: SandboxId.of(id),
            workspaceId: this.pool.workspaceId,
            key: SandboxKey.of(`task-of-${id}`),
            host: this.host,
            tokenHash: tokenHashOf(id),
            workingCopies: null,
            runId: RunId.of(run),
            at: this.now,
          }),
        ];

        return 'done';
      }
      case 'a runner asks and waits':
        return this.admitted(null) ? 'done' : 'the pool is full';
      case 'a runner asks and starts a warm sandbox': {
        const runner = this.admitted(null);

        if (!runner) {
          return 'the pool is full';
        }

        const requested = this.sandboxes.find((each) =>
          each.warmFits(runner.offer),
        );
        const starts =
          requested && WarmSlots.roomForWarm(this.host, this.holders);

        this.leaves(runner);

        return starts
          ? this.revised(
              requested,
              requested.placeWarmOn(
                this.host,
                runner.offer,
                tokenHashOf(requested.id.value),
                null,
                this.now,
              ),
            )
          : 'nothing';
      }
      case 'a runner in no sandbox leaves':
        return this.leaves(
          this.alive.find((each) => each.isOpenClaimAt(this.now)),
        );
      case 'a queued run waits': {
        const chosen = WarmSlots.toDrainForQueuedRun(
          this.host,
          this.holders,
          this.onHost,
          this.now,
        );

        return chosen
          ? this.revised(
              chosen,
              chosen.drainedForQueuedRun(this.host, this.now),
            )
          : 'nothing';
      }
    }
  }

  private takeIn(sandbox: Sandbox, does: InSandbox): Answer {
    const waiting = this.alive.find((each) => each.waitsInOneOf([sandbox.id]));

    switch (does) {
      case 'a runner enters':
        return !sandbox.takesRunOn(this.host, this.now)
          ? 'it takes no run'
          : this.admitted(sandbox)
            ? 'done'
            : 'the pool is full';
      case 'its runner takes a run':
        return waiting ? this.takesARun(sandbox, waiting) : 'nothing';
      case 'its runner leaves':
        return this.leaves(waiting);
      case 'its run ends': {
        const run = sandbox.leases.find((each) => each.isForRun)?.holder.id;

        if (run === undefined) {
          return 'nothing';
        }
        this.runners = this.runners.map((each) =>
          each.work?.id === run ? each.ended(this.now) : each,
        );

        return this.revised(
          sandbox,
          sandbox.releaseRun(RunId.of(run), this.now),
        );
      }
      case 'an editor opens':
        return this.revised(
          sandbox,
          sandbox.holdAttached(LeaseHolder.editor('editor_1'), this.now),
        );
      case 'it drains':
        return this.revised(sandbox, sandbox.drainedWhenPlaced());
      case 'its host drops':
        return this.revised(sandbox, sandbox.droppedBy(HOST_ID, this.now));
      case 'its host stops reporting':
        this.unreported.add(sandbox.id.value);

        return 'done';
    }
  }

  private takesARun(sandbox: Sandbox, runner: Runner): Answer {
    const run = RunId.of(`run_${this.next}`);
    const wanted = {
      runId: run,
      workspaceId: this.pool.workspaceId,
      key: sandbox.key ?? SandboxKey.of(`task-of-${run.value}`),
      line: LINE,
      lineFingerprint: SETUP,
    };
    const held =
      sandbox.warm === null
        ? sandbox.holdRunFor(wanted, this.host, this.now)
        : sandbox.adoptFor(wanted, this.host, this.now);

    if (!held.holdsRun(run)) {
      this.leaves(runner);

      return 'it takes no run';
    }

    this.next += 1;
    this.keep(held);
    this.keep(runner.claim(RunnerWork.run(run.value), this.now));

    return 'done';
  }

  shown(): Shown {
    const { holders } = this;

    return {
      sandboxes: Object.fromEntries(
        this.sandboxes
          .filter((each) => each.isLive)
          .map((each) => [
            each.id.value,
            {
              warm: each.isWarm,
              stage: each.isRequested ? 'requested' : each.current,
              runs: each.leases.flatMap(({ isForRun, holder }) =>
                isForRun ? [holder.id] : [],
              ),
            },
          ]),
      ),
      runners: Object.fromEntries(
        this.alive.map((each) => [
          each.id.value,
          { enters: each.enters?.value ?? null, run: each.work?.id ?? null },
        ]),
      ),
      poolSlots: this.occupancy.taken,
      hostSlots: holders.taken,
      hostHolders: [...holders.runners, ...holders.idleSandboxes]
        .map((each) => ('value' in each ? each.value : each.id.value))
        .sort(),
      free: holders.freeIn(this.capacity),
    };
  }
}

export const walked = ({ start, steps }: History): readonly After[] => {
  const floor = new Floor(start);

  return steps.map((step) => {
    const answer = floor.take(step);

    return { answer, ...floor.shown() };
  });
};
