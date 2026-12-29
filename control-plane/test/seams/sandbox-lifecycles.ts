// One sandbox under any order of host, run, editor and sweeper actions: the walks that the sandbox oracles take, the
// model of what the sandbox is after each step, and the driver that takes the same steps with a real one.
//
// The model is written from the rules, with the sandbox as plain facts: at most one run and one archive hold it, and
// every time is in milliseconds since the start.
import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import { aHost } from '@runners/domain/aggregates/runner-pool.fake-spec';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  DRAIN_POLICY,
  tokenHashOf,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { LeaseHolder } from '@runners/domain/value-objects/lease-holder.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { WarmPart } from '@runners/domain/value-objects/warm-part.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

import { walksFrom } from './walks';

// ---- The steps ----

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const ONLINE_FOR = 90 * SECOND;
const TIME_TO_APPEAR = MINUTE;
const LEASE = 2 * MINUTE;
const GRACE = 10 * MINUTE;
const ATTACHED_LIMIT = 12 * HOUR;
const WARM_AGE = 24 * HOUR;
const RETENTION = 24 * HOUR;

const WAIT_NAMES = [
  'a minute',
  '90 seconds',
  'two minutes',
  'ten minutes',
  'twelve hours',
  'a day',
] as const;

type WaitName = (typeof WAIT_NAMES)[number];

// Each as long as one of the limits above.
const WAITS: Readonly<Record<WaitName, number>> = {
  'a minute': TIME_TO_APPEAR,
  '90 seconds': ONLINE_FOR,
  'two minutes': LEASE,
  'ten minutes': GRACE,
  'twelve hours': ATTACHED_LIMIT,
  'a day': WARM_AGE,
};

const ASKERS = [
  'run 1',
  'run 2',
  'run 2 of another key',
  'run 2 of no key',
  'run 2 of another line',
  'run 2 of no line',
  'run 2 of another setup',
  'run 2 of another workspace',
] as const;

type Asker = (typeof ASKERS)[number];

// The runs that may want the sandbox. Each but the first two differs in one thing from what the sandbox is for.
const ASKING: Readonly<Record<Asker, Partial<Asking> & Pick<Asking, 'run'>>> = {
  'run 1': { run: 'run_1' },
  'run 2': { run: 'run_2' },
  'run 2 of another key': { run: 'run_2', key: 'task-b' },
  'run 2 of no key': { run: 'run_2', key: null },
  'run 2 of another line': { run: 'run_2', line: 'line_2' },
  'run 2 of no line': { run: 'run_2', line: null },
  'run 2 of another setup': { run: 'run_2', setup: 'setup_2' },
  'run 2 of another workspace': { run: 'run_2', workspace: 'ws_2' },
};

interface Asking {
  readonly run: string;
  readonly key: string | null;
  readonly line: string | null;
  readonly setup: string;
  readonly workspace: string;
}

const SANDBOX = 'sandbox_1';
const KEY = 'task-a';
const FOR = {
  key: KEY,
  line: 'line_1',
  setup: 'setup_1',
  workspace: 'ws_1',
} as const;

const askingOf = (name: Asker): Asking => ({
  ...FOR,
  ...ASKING[name],
});

type Wait = { readonly does: 'wait'; readonly for: WaitName };

type Heartbeat = {
  readonly does: 'host reports';
  readonly it: 'it' | 'without it' | 'it and stops';
};

type Bare =
  | 'retire'
  | 'work goes on'
  | 'retire warm'
  | 'drain for a queued run'
  | 'drain when placed'
  | 'replaced for a run'
  | 'drain when due'
  | 'sweep leases'
  | 'unreported'
  | 'purge';

type Act =
  | { readonly does: Bare }
  | { readonly does: 'place'; readonly fits: 'fitting' | 'misfit' }
  | {
      readonly does: 'hold for' | 'adopt for';
      readonly asking: Asker;
    }
  | {
      readonly does: 'place and hold' | 'release' | 'retire run';
      readonly run: string;
    }
  | {
      readonly does: 'archive' | 'renew archive' | 'release archive';
      readonly run: string;
      readonly attempt: number;
    }
  | {
      readonly does: 'editor opens' | 'editor closes';
      readonly editor: string;
    }
  | { readonly does: 'dropped by'; readonly host: 'its host' | 'another' }
  | { readonly does: 'stranded on'; readonly host: 'its host' | 'no host' };

export type Step = Wait | Heartbeat | Act;

const RUNS = ['run_1', 'run_2'] as const;
const EDITORS = ['editor_1', 'editor_2'] as const;

const bare = (...all: readonly Bare[]): readonly Act[] =>
  all.map((does) => ({ does }));

const nameOf = (step: Step): string => Object.values(step).join(' ');

const TAKING: readonly Act[] = [
  { does: 'place', fits: 'fitting' },
  { does: 'place', fits: 'misfit' },
  ...RUNS.map((run): Act => ({ does: 'place and hold', run })),
  ...ASKERS.flatMap((asking): readonly Act[] => [
    { does: 'hold for', asking },
    { does: 'adopt for', asking },
  ]),
];

const HOLDING: readonly Act[] = [
  ...RUNS.flatMap((run): readonly Act[] => [
    { does: 'release', run },
    ...[1, 2].flatMap((attempt): readonly Act[] => [
      { does: 'archive', run, attempt },
      { does: 'renew archive', run, attempt },
      { does: 'release archive', run, attempt },
    ]),
  ]),
  ...EDITORS.flatMap((editor): readonly Act[] => [
    { does: 'editor opens', editor },
    { does: 'editor closes', editor },
  ]),
  ...bare('sweep leases'),
];

const CLOSING: readonly Act[] = [
  ...bare(
    'retire',
    'work goes on',
    'retire warm',
    'drain for a queued run',
    'drain when placed',
    'replaced for a run',
    'drain when due',
  ),
  ...RUNS.map((run): Act => ({ does: 'retire run', run })),
];

const LOSING: readonly Act[] = [
  ...bare('unreported', 'purge'),
  { does: 'dropped by', host: 'its host' },
  { does: 'dropped by', host: 'another' },
  { does: 'stranded on', host: 'its host' },
  { does: 'stranded on', host: 'no host' },
];

const TIME: readonly Step[] = [
  ...WAIT_NAMES.map((each): Step => ({
    does: 'wait',
    for: each,
  })),
  ...(['it', 'without it', 'it and stops'] as const).map((it): Step => ({
    does: 'host reports',
    it,
  })),
];

// ---- The model ----

interface Archive {
  readonly run: string;
  readonly attempt: number;
  readonly at: number;
}

interface Facts {
  readonly stage: 'open' | 'draining' | 'gone';
  readonly warm: boolean;
  readonly key: string | null;
  readonly retiring: boolean;
  readonly onHost: boolean;
  readonly run: string | null;
  readonly archive: Archive | null;
  // Each editor, and when it last said that it is there.
  readonly editors: Readonly<Record<string, number>>;
  readonly idleSince: number | null;
  readonly startedAt: number;
  readonly goneAt: number | null;
}

interface World {
  readonly now: number;
  readonly beat: {
    readonly at: number;
    readonly reports: boolean;
    readonly stopping: boolean;
  };
  readonly sandbox: Facts;
}

const ORIGINS = ['warm', 'requested', 'for a run', 'keyless'] as const;

type Origin = (typeof ORIGINS)[number];

const begun = (origin: Origin): World => {
  const holds = origin === 'for a run' || origin === 'keyless';

  return {
    now: 0,
    beat: { at: 0, reports: true, stopping: false },
    sandbox: {
      stage: 'open',
      warm: origin === 'warm',
      key: origin === 'requested' || origin === 'for a run' ? KEY : null,
      retiring: false,
      onHost: holds,
      run: holds ? 'run_1' : null,
      archive: null,
      editors: {},
      idleSince: holds ? null : 0,
      startedAt: 0,
      goneAt: null,
    },
  };
};

const online = ({ now, beat }: World): boolean => now - beat.at < ONLINE_FOR;

const takesARun = (world: World): boolean => {
  const { beat, sandbox } = world;

  return (
    sandbox.stage === 'open' &&
    sandbox.onHost &&
    sandbox.idleSince !== null &&
    online(world) &&
    beat.reports &&
    !beat.stopping
  );
};

const lost = (sandbox: Facts, now: number): Facts =>
  sandbox.stage === 'gone'
    ? sandbox
    : { ...sandbox, stage: 'gone', retiring: false, goneAt: now };

// A sandbox that closes: its host stops it, or, if no host has it, it is gone at once.
const closed = (sandbox: Facts, now: number): Facts =>
  sandbox.stage !== 'open'
    ? sandbox
    : sandbox.onHost
      ? { ...sandbox, stage: 'draining', warm: false, retiring: false }
      : lost(sandbox, now);

const liveEditors = ({ editors }: Facts, now: number): boolean =>
  Object.values(editors).some((at) => now - at < LEASE);

// Its finished work lets it close as soon as no run and no editor holds it.
const settled = (sandbox: Facts, now: number): Facts =>
  sandbox.retiring && sandbox.run === null && !liveEditors(sandbox, now)
    ? closed(sandbox, now)
    : sandbox;

// Some holder let go. It is idle from now once nothing holds it, or once only editors are left of a run.
const letGo = (
  sandbox: Facts,
  left: Partial<Pick<Facts, 'run' | 'archive' | 'editors'>>,
  now: number,
): Facts => {
  const next = { ...sandbox, ...left };
  const occupied = next.run !== null || next.archive !== null;
  const empty = !occupied && Object.keys(next.editors).length === 0;

  return settled(
    {
      ...next,
      idleSince: occupied ? null : empty ? now : (sandbox.idleSince ?? now),
    },
    now,
  );
};

const swept = (sandbox: Facts, now: number): Facts => {
  const editors = Object.fromEntries(
    Object.entries(sandbox.editors).filter(([, at]) => now - at < LEASE),
  );
  const archive =
    sandbox.archive && now - sandbox.archive.at < LEASE
      ? sandbox.archive
      : null;
  const expired =
    archive !== sandbox.archive ||
    Object.keys(editors).length < Object.keys(sandbox.editors).length;

  return expired ? letGo(sandbox, { archive, editors }, now) : sandbox;
};

const held = (sandbox: Facts, run: string): Facts => ({
  ...sandbox,
  run,
  idleSince: null,
  retiring: false,
});

const started = (sandbox: Facts, now: number): Facts => ({
  ...sandbox,
  onHost: true,
  startedAt: now,
  idleSince: now,
});

const due = (sandbox: Facts, now: number): boolean => {
  if (sandbox.idleSince === null) {
    return false;
  }

  return sandbox.warm
    ? now - sandbox.startedAt >= WARM_AGE
    : now - sandbox.idleSince >=
        (Object.keys(sandbox.editors).length > 0 ? ATTACHED_LIMIT : GRACE);
};

type Outcome = Facts | 'refused' | 'removed';

const acted = (world: World, act: Act): Outcome => {
  const { now, beat, sandbox } = world;
  const { stage, warm, key, onHost, run, archive, editors } = sandbox;
  const live = stage !== 'gone';
  const waitsForAHost = stage === 'open' && !onHost;

  switch (act.does) {
    case 'place':
      return waitsForAHost &&
        (!warm || (act.fits === 'fitting' && !beat.stopping))
        ? started(sandbox, now)
        : 'refused';
    case 'place and hold':
      return waitsForAHost && !warm
        ? held(started(sandbox, now), act.run)
        : 'refused';
    case 'hold for': {
      const asking = askingOf(act.asking);

      return key !== null &&
        asking.key === key &&
        asking.workspace === FOR.workspace &&
        takesARun(world)
        ? held(sandbox, asking.run)
        : sandbox;
    }
    case 'adopt for': {
      const asking = askingOf(act.asking);

      return warm &&
        asking.key !== null &&
        asking.line === FOR.line &&
        asking.setup === FOR.setup &&
        asking.workspace === FOR.workspace &&
        takesARun(world)
        ? held({ ...sandbox, warm: false, key: asking.key }, asking.run)
        : sandbox;
    }
    case 'release':
      return run === act.run ? letGo(sandbox, { run: null }, now) : sandbox;
    case 'retire run': {
      if (run !== act.run) {
        return sandbox;
      }

      const without = letGo(sandbox, { run: null }, now);

      return liveEditors(without, now) ? without : closed(without, now);
    }
    case 'archive': {
      const kept = swept(sandbox, now);
      const another =
        kept.archive !== null && kept.archive.attempt !== act.attempt;

      return live && key !== null && run === act.run && !another
        ? { ...kept, archive: { run, attempt: act.attempt, at: now } }
        : sandbox;
    }
    case 'renew archive': {
      const kept = swept(sandbox, now);

      return live &&
        kept.archive?.run === act.run &&
        kept.archive.attempt === act.attempt
        ? { ...kept, archive: { ...kept.archive, at: now } }
        : sandbox;
    }
    case 'release archive':
      return archive?.run === act.run && archive.attempt === act.attempt
        ? letGo(sandbox, { archive: null }, now)
        : sandbox;
    case 'editor opens':
      return stage === 'open' && !warm
        ? { ...sandbox, editors: { ...editors, [act.editor]: now } }
        : sandbox;
    case 'editor closes':
      return act.editor in editors
        ? letGo(
            sandbox,
            {
              editors: Object.fromEntries(
                Object.entries(editors).filter(([each]) => each !== act.editor),
              ),
            },
            now,
          )
        : sandbox;
    case 'sweep leases':
      return swept(sandbox, now);
    case 'retire':
      return stage === 'open' && key !== null
        ? settled(swept({ ...sandbox, retiring: true }, now), now)
        : sandbox;
    case 'work goes on':
      return stage === 'open' ? { ...sandbox, retiring: false } : sandbox;
    case 'retire warm':
      return !warm || stage !== 'open'
        ? sandbox
        : onHost
          ? closed(sandbox, now)
          : 'removed';
    case 'drain for a queued run':
      return takesARun(world) &&
        (warm || (key !== null && !liveEditors(sandbox, now)))
        ? closed(sandbox, now)
        : sandbox;
    case 'drain when placed':
    case 'replaced for a run':
      return onHost ? closed(sandbox, now) : sandbox;
    case 'drain when due': {
      const kept = swept(sandbox, now);

      return due(kept, now) ? closed(kept, now) : kept;
    }
    case 'unreported':
      return onHost &&
        !beat.reports &&
        now - sandbox.startedAt >= TIME_TO_APPEAR
        ? lost(sandbox, now)
        : sandbox;
    case 'dropped by':
      return onHost && act.host === 'its host' ? lost(sandbox, now) : sandbox;
    case 'stranded on':
      return onHost && (act.host === 'no host' || !online(world))
        ? lost(sandbox, now)
        : sandbox;
    case 'purge':
      return sandbox.goneAt !== null && now - sandbox.goneAt >= RETENTION
        ? 'removed'
        : sandbox;
  }
};

// ---- The histories ----

interface History {
  readonly origin: Origin;
  readonly steps: readonly Step[];
  // The last wait is a millisecond shorter than its limit.
  readonly short: boolean;
}

const msOf = (step: Wait, early: boolean): number =>
  WAITS[step.for] - (early ? 1 : 0);

const earlyAt = ({ steps, short }: History): number =>
  short ? steps.map((each) => each.does).lastIndexOf('wait') : -1;

const beatOf = ({ it }: Heartbeat) => ({
  reports: it !== 'without it',
  stopping: it === 'it and stops',
});

interface Said {
  readonly said: Outcome;
  readonly world: World;
}

const stepped = (world: World, step: Step, early = false): Said | null => {
  if (step.does === 'wait') {
    return {
      said: world.sandbox,
      world: { ...world, now: world.now + msOf(step, early) },
    };
  }

  if (step.does === 'host reports') {
    return {
      said: world.sandbox,
      world: { ...world, beat: { at: world.now, ...beatOf(step) } },
    };
  }

  const said = acted(world, step);

  return said === 'removed'
    ? null
    : {
        said,
        world: said === 'refused' ? world : { ...world, sandbox: said },
      };
};

// How many of the limits a time is past.
const past = (
  at: number | null | undefined,
  now: number,
  ...limits: readonly number[]
): number | null =>
  at === null || at === undefined
    ? null
    : limits.filter((limit) => now - at >= limit).length;

const leasesOf = ({ now, sandbox }: World) => {
  const { run, archive, editors } = sandbox;

  return {
    run: run !== null,
    archive: archive && {
      ofTheRun: archive.run === run,
      expired: past(archive.at, now, LEASE),
    },
    editor: Object.values(editors).some((at) => now - at < LEASE),
    expiredEditor: Object.values(editors).some((at) => now - at >= LEASE),
  };
};

// What keeps its host from taking a run, if anything does.
const hostOf = (world: World): string | null => {
  const { beat, sandbox } = world;

  return !sandbox.onHost || sandbox.stage === 'gone'
    ? null
    : !online(world)
      ? 'silent'
      : !beat.reports
        ? 'without it'
        : beat.stopping
          ? 'stopping'
          : 'ready';
};

const stageOf = ({ sandbox }: World) => [
  sandbox.stage,
  sandbox.warm,
  sandbox.key !== null,
  sandbox.retiring,
  sandbox.onHost,
];

// The last step of a walk is what a law is about, and `apart` says which states before it the law tells apart.
interface About {
  readonly last: readonly Act[];
  readonly apart: (world: World) => unknown;
}

export const TAKING_RUNS: About = {
  last: TAKING,
  apart: (world) => [
    stageOf(world),
    world.sandbox.run !== null,
    world.sandbox.archive !== null,
    Object.keys(world.sandbox.editors).length > 0,
    hostOf(world),
  ],
};

export const HOLDING_IT: About = {
  last: HOLDING,
  apart: (world) => [
    stageOf(world),
    leasesOf(world),
    world.sandbox.archive?.attempt,
    past(world.sandbox.idleSince, world.now, 1),
  ],
};

export const CLOSING_IT: About = {
  last: CLOSING,
  apart: (world) => {
    const { now, sandbox } = world;

    return [
      stageOf(world),
      leasesOf(world),
      sandbox.idleSince === null || hostOf(world) === 'ready',
      sandbox.warm
        ? past(sandbox.startedAt, now, WARM_AGE)
        : past(sandbox.idleSince, now, GRACE, ATTACHED_LIMIT),
    ];
  },
};

export const LOSING_IT: About = {
  last: LOSING,
  apart: (world) => {
    const { now, sandbox } = world;

    return [
      stageOf(world),
      sandbox.run !== null,
      hostOf(world),
      sandbox.onHost && past(sandbox.startedAt, now, TIME_TO_APPEAR),
      past(sandbox.goneAt, now, RETENTION),
    ];
  },
};

// All that decides what the next steps do.
const factsIn = (world: World): unknown => {
  const { now, beat, sandbox } = world;

  return [
    stageOf(world),
    leasesOf(world),
    sandbox.archive?.attempt,
    past(sandbox.idleSince, now, 1, GRACE, ATTACHED_LIMIT),
    past(sandbox.startedAt, now, TIME_TO_APPEAR, WARM_AGE),
    past(sandbox.goneAt, now, RETENTION),
    online(world),
    beat.reports,
    beat.stopping,
  ];
};

export const historiesOf = ({ last, apart }: About): readonly History[] =>
  ORIGINS.flatMap((origin) =>
    walksFrom<World, Step>({
      start: begun(origin),
      steps: [...TIME, ...TAKING, ...HOLDING, ...CLOSING, ...LOSING],
      after: (world, step) => stepped(world, step)?.world ?? null,
      facts: factsIn,
      apart,
    }).flatMap(({ steps }) =>
      last.flatMap((each): readonly History[] => {
        const history = { origin, steps: [...steps, each], short: false };

        return steps.some(({ does }) => does === 'wait')
          ? [history, { ...history, short: true }]
          : [history];
      }),
    ),
  );

export const labelOf = ({ origin, steps, short }: History): string =>
  `${origin}: ${steps.map(nameOf).join('; ')}${short ? ' (the last wait a millisecond less)' : ''}`;

// What the sandbox is after each step, and which steps are refused.
export const expectedOf = (history: History): readonly Outcome[] => {
  const all: Outcome[] = [];
  let world = begun(history.origin);

  for (const [place, step] of history.steps.entries()) {
    const next = stepped(world, step, place === earlyAt(history));

    all.push(next?.said ?? 'removed');
    world = next?.world ?? world;
  }

  return all;
};

// ---- The driver ----

const START = new Date('2026-11-20T09:00:00.000Z');
const HOST = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDE');
const ANOTHER_HOST = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDF');
const WORKSPACE = WorkspaceId.of(FOR.workspace);

const OFFERS = {
  fitting: RunnerOffer.of(['gpu', 'linux']),
  misfit: RunnerOffer.of(['linux']),
};

const WARM = WarmPart.of({
  lineId: LineId.of(FOR.line),
  placement: RunnerPlacement.of(['gpu']),
  checkouts: [{ path: 'widgets', setup: 'npm ci' }],
  fingerprint: FOR.setup,
});

const hostAt = (
  at: Date,
  { reports, stopping }: { reports: boolean; stopping: boolean },
): RunnerHost =>
  aHost({ at, id: HOST, sandboxes: reports ? [SANDBOX] : [], stopping });

const created = (origin: Origin, host: RunnerHost): Sandbox => {
  const input = {
    id: SandboxId.of(SANDBOX),
    workspaceId: WORKSPACE,
    at: START,
  };

  switch (origin) {
    case 'warm':
      return Sandbox.requestWarm({ ...input, warm: WARM });
    case 'requested':
      return Sandbox.request({ ...input, key: SandboxKey.of(KEY) });
    case 'for a run':
    case 'keyless':
      return Sandbox.startForRun({
        ...input,
        key: origin === 'keyless' ? null : SandboxKey.of(KEY),
        host,
        tokenHash: tokenHashOf(SANDBOX),
        workingCopies: null,
        runId: RunId.of('run_1'),
      });
  }
};

const runOf = (name: Asker) => {
  const { run, key, line, setup, workspace } = askingOf(name);

  return {
    runId: RunId.of(run),
    workspaceId: WorkspaceId.of(workspace),
    key: key === null ? null : SandboxKey.of(key),
    line: line === null ? null : LineId.of(line),
    lineFingerprint: setup,
  };
};

const applied = (
  sandbox: Sandbox,
  act: Act,
  host: RunnerHost,
  now: Date,
): Sandbox | 'removed' => {
  switch (act.does) {
    case 'place':
      return sandbox.warm === null
        ? sandbox.placeOn(host, tokenHashOf(SANDBOX), null, now)
        : sandbox.placeWarmOn(
            host,
            OFFERS[act.fits],
            tokenHashOf(SANDBOX),
            null,
            now,
          );
    case 'place and hold':
      return sandbox
        .placeOn(host, tokenHashOf(SANDBOX), null, now)
        .holdRun(RunId.of(act.run), now);
    case 'hold for':
      return sandbox.holdRunFor(runOf(act.asking), host, now);
    case 'adopt for':
      return sandbox.adoptFor(runOf(act.asking), host, now);
    case 'release':
      return sandbox.releaseRun(RunId.of(act.run), now);
    case 'retire run':
      return sandbox.retireRun(RunId.of(act.run), now);
    case 'archive':
      return sandbox.holdArchiveOf(RunId.of(act.run), act.attempt, now);
    case 'renew archive':
      return sandbox.renewArchiveOf(RunId.of(act.run), act.attempt, now);
    case 'release archive':
      return sandbox.releaseArchiveOf(RunId.of(act.run), act.attempt, now);
    case 'editor opens':
      return sandbox.holdAttached(LeaseHolder.editor(act.editor), now);
    case 'editor closes':
      return sandbox.releaseAttached(LeaseHolder.editor(act.editor), now);
    case 'sweep leases':
      return sandbox.withoutExpiredLeases(now);
    case 'retire':
      return sandbox.retire(now);
    case 'work goes on':
      return sandbox.stayOpen();
    case 'retire warm':
      return sandbox.retireWarm();
    case 'drain for a queued run':
      return sandbox.drainedForQueuedRun(host, now);
    case 'drain when placed':
      return sandbox.drainedWhenPlaced();
    case 'replaced for a run':
      return sandbox.replacedForRun();
    case 'drain when due':
      return sandbox.drainedWhenDue(DRAIN_POLICY, now);
    case 'unreported':
      return sandbox.unreportedOn(host, now);
    case 'dropped by':
      return sandbox.droppedBy(
        act.host === 'its host' ? HOST : ANOTHER_HOST,
        now,
      );
    case 'stranded on':
      return act.host === 'its host'
        ? sandbox.strandedOn(host, now)
        : sandbox.withoutHost(false, now);
    case 'purge':
      return sandbox.isExpiredAt(now) ? 'removed' : sandbox;
  }
};

// A state that cannot be stored and loaded again fails here.
const reloaded = (sandbox: Sandbox): Sandbox =>
  Sandbox.rehydrate({
    id: sandbox.id,
    workspaceId: sandbox.workspaceId,
    key: sandbox.key,
    stage: sandbox.stage,
    leases: sandbox.leases,
    idleSince: sandbox.idleSince,
    hostMissedSince: sandbox.hostMissedSince,
    startedAt: sandbox.startedAt,
    base: sandbox.base,
    version: sandbox.version,
  });

const since = (at: Date): number => at.getTime() - START.getTime();

// The facts of the model, read from a real sandbox. Two runs or two archives at once are both told.
const factsOf = (sandbox: Sandbox) => {
  const runs = sandbox.leases.filter((each) => each.isForRun);
  const archives = sandbox.leases
    .filter((each) => each.isForArchive)
    .map((each) => ({
      run: each.holder.id,
      attempt: each.attempt,
      at: since(each.renewedAt),
    }));

  return {
    stage: sandbox.current,
    warm: sandbox.warm !== null,
    key: sandbox.key?.value ?? null,
    retiring: sandbox.isRetiring,
    onHost: sandbox.isOn(HOST),
    run: runs.length === 0 ? null : runs.map((each) => each.holder.id).join(),
    archive:
      archives.length === 0
        ? null
        : archives.length === 1
          ? archives[0]
          : archives,
    editors: Object.fromEntries(
      sandbox.leases
        .filter((each) => each.isForEditor)
        .map((each) => [each.holder.id, since(each.renewedAt)]),
    ),
    idleSince: sandbox.idleSince && since(sandbox.idleSince),
    startedAt: since(sandbox.startedAt),
    goneAt: sandbox.goneAt && since(sandbox.goneAt),
  };
};

export const walked = (history: History): readonly unknown[] => {
  const all: unknown[] = [];
  let now = START;
  let host = hostAt(START, { reports: true, stopping: false });
  let sandbox = created(history.origin, host);

  for (const [place, step] of history.steps.entries()) {
    if (step.does === 'wait') {
      now = new Date(now.getTime() + msOf(step, place === earlyAt(history)));
    } else if (step.does === 'host reports') {
      host = hostAt(now, beatOf(step));
    } else {
      try {
        const next = applied(sandbox, step, host, now);

        if (next === 'removed') {
          all.push(next);
          continue;
        }
        sandbox = reloaded(next);
      } catch (error) {
        if (
          !(error instanceof InconsistentStateError) ||
          !step.does.startsWith('place')
        ) {
          throw error;
        }
        all.push('refused');
        continue;
      }
    }
    all.push(factsOf(sandbox));
  }

  return all;
};
