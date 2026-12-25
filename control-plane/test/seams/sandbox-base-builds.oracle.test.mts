// What a person who orders a base reads of it, and when the same name can be ordered again.
//
//   a host takes it; its host says it is built     // → built, and the name is held for 24 hours
//   a host takes it; its host loses it             // → failed, and the name can be ordered at once
//   15 minutes pass                                // → failed: no host took it
//   the same; ordered again; the first host says it is built   // → the second build goes on
import { BaseBuilds } from '@runners/application/services/base-builds.service';
import { Sandboxes } from '@runners/application/services/sandboxes.service';
import {
  aHost,
  HOST_ID,
  POOL_ID,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  DRAIN_POLICY,
  sandboxTokens,
  storedSandboxes,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import { BaseAlreadyBuildingError } from '@runners/domain/exceptions/base-already-building.error';
import { BaseAlreadyBuiltError } from '@runners/domain/exceptions/base-already-built.error';
import { BaseBuildEndedError } from '@runners/domain/exceptions/base-build-ended.error';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const STEPS = [
  'someone orders the base',
  'a host takes it',
  'its host says it is built',
  'its host says it failed',
  'the host of the first order says it is built',
  'its host loses it',
  '15 minutes pass',
  'almost 2 hours pass',
  'a second passes',
  '24 hours pass',
  'Spotlight clears up',
] as const;

type Step = (typeof STEPS)[number];

type History = readonly Step[];

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const PASSES: Partial<Record<Step, number>> = {
  '15 minutes pass': 15 * MINUTE,
  'almost 2 hours pass': 2 * HOUR - SECOND,
  'a second passes': SECOND,
  '24 hours pass': 24 * HOUR,
};

type State =
  | 'building'
  | 'built'
  | 'failed: its setup failed'
  | 'failed: no host took it'
  | 'failed: no host reported it'
  | 'failed: the host lost it';

type Answer = 'ordered' | 'already building' | 'already built' | 'too late';

interface Outcome {
  readonly answer: Answer | null;
  // One for each order, or null once Spotlight knows the build no more.
  readonly builds: readonly (State | null)[];
}

interface Build {
  readonly ordered: number;
  taken: number | null;
  ended: { readonly state: State; readonly at: number } | null;
  lost: number | null;
  known: boolean;
}

const expectedOf = (history: History): readonly Outcome[] => {
  const orderedAt = (at: number): Build => ({
    ordered: at,
    taken: null,
    ended: null,
    lost: null,
    known: true,
  });
  const first = orderedAt(0);
  const builds = [first];
  let latest = first;
  let now = 0;

  const passes = (): void => {
    for (const build of builds) {
      if (build.ended) {
        continue;
      }
      if (build.taken === null && now - build.ordered >= 15 * MINUTE) {
        build.ended = {
          state: 'failed: no host took it',
          at: build.ordered + 15 * MINUTE,
        };
      }
      if (build.taken !== null && now - build.taken >= 2 * HOUR) {
        build.ended = {
          state: 'failed: no host reported it',
          at: build.taken + 2 * HOUR,
        };
      }
    }
  };
  const says = (build: Build, state: State): Answer | null => {
    if (!build.known || build.taken === null) {
      return null;
    }
    if (build.ended) {
      return 'too late';
    }
    build.ended = { state, at: now };
    return null;
  };
  const orders = (): Answer => {
    if (builds.some((each) => !each.ended)) {
      return 'already building';
    }
    if (
      builds.some(
        (each) =>
          each.ended?.state === 'built' && now - each.ended.at < 24 * HOUR,
      )
    ) {
      return 'already built';
    }

    // No host has the sandbox of a build that nobody took, so it is gone as soon as somebody notices.
    if (latest.taken === null) {
      latest.lost ??= now;
    }
    latest = orderedAt(now);
    builds.push(latest);
    return 'ordered';
  };
  const answers = (step: Step): Answer | null => {
    switch (step) {
      case 'someone orders the base':
        return orders();
      case 'a host takes it':
        if (!latest.ended) {
          latest.taken ??= now;
        }
        return null;
      case 'its host says it is built':
        return says(latest, 'built');
      case 'its host says it failed':
        return says(latest, 'failed: its setup failed');
      case 'the host of the first order says it is built':
        return says(first, 'built');
      case 'its host loses it':
        if (latest.taken !== null) {
          latest.lost ??= now;
          latest.ended ??= { state: 'failed: the host lost it', at: now };
        }
        return null;
      case 'Spotlight clears up':
        for (const build of builds) {
          if (build.lost !== null && now - build.lost >= 24 * HOUR) {
            build.known = false;
          }
          if (build.taken === null && build.ended) {
            build.lost ??= now;
          }
        }
        return null;
      case '15 minutes pass':
      case 'almost 2 hours pass':
      case 'a second passes':
      case '24 hours pass':
        return null;
    }
  };

  return history.map((step) => {
    now += PASSES[step] ?? 0;
    passes();
    const answer = answers(step);

    return {
      answer,
      builds: builds.map((each) =>
        each.known ? (each.ended?.state ?? 'building') : null,
      ),
    };
  });
};

const HISTORIES: readonly History[] = sequences(STEPS, 3).flatMap((history) => [
  ...(history.length > 0 ? [history] : []),
  ...(history.length === 3 ? [['a host takes it' as const, ...history]] : []),
]);

const START = Date.UTC(2026, 11, 24);

const STORE = 's3://team-a';

const POOL = { kind: 'pool' as const, id: POOL_ID.value };

const OFFER = RunnerOffer.of(['linux']).keeping(WorkingCopyStoreName.of(STORE));

const ORDER = {
  warm: {
    workspaceId: 'ws_1',
    lineId: 'line_1',
    placement: {
      labelGroups: [['linux']],
      image: null,
      workingCopies: { kind: 'store' as const, store: STORE },
    },
    checkouts: [{ path: 'widgets', setup: 'npm ci' }],
    fingerprint: 'fingerprint_1',
  },
  requester: POOL,
  repositories: ['acme/widgets'],
  store: STORE,
  name: 'base-v1',
  from: null,
};

const REASONS: readonly (readonly [string, State])[] = [
  ['No host of the pool or trust took', 'failed: no host took it'],
  ['No host reported', 'failed: no host reported it'],
  ['The host lost', 'failed: the host lost it'],
  ['npm ci', 'failed: its setup failed'],
];

const stateOf = (build: {
  readonly state: 'building' | 'built' | 'failed';
  readonly error: string | null;
}): State => {
  if (build.state !== 'failed') {
    return build.state;
  }

  const reason = REASONS.find(([text]) => build.error?.startsWith(text));

  if (!reason) {
    throw new Error(`The build failed for another reason: ${build.error}`);
  }

  return reason[1];
};

const REFUSALS = [
  [BaseAlreadyBuildingError, 'already building'],
  [BaseAlreadyBuiltError, 'already built'],
  [BaseBuildEndedError, 'too late'],
] as const;

const answered = async (
  work: () => Promise<Answer | null>,
): Promise<Answer | null> => {
  try {
    return await work();
  } catch (error) {
    const refusal = REFUSALS.find(([Refusal]) => error instanceof Refusal);

    if (!refusal) {
      throw error;
    }

    return refusal[1];
  }
};

const walked = async (history: History): Promise<readonly Outcome[]> => {
  const { stored, sandboxes, placements } = storedSandboxes();
  let now = new Date(START);

  // The database refuses a second build of a name in a store while one is stored as building.
  const add = sandboxes.add.getMockImplementation();
  sandboxes.add.mockImplementation(async (sandbox: Sandbox) => {
    if ([...stored.values()].some((each) => each.base?.isBuilding)) {
      throw new BaseAlreadyBuildingError(ORDER.name);
    }
    await add?.(sandbox);
  });

  let ids = 0;
  const logger = partial<LoggerPort>({ info: () => {} });
  const builds = new BaseBuilds(
    sandboxes,
    { generate: () => `sandbox_${++ids}` },
    logger,
  );
  // Its host is online, and reports every sandbox that it did not lose.
  const service = new Sandboxes(
    sandboxes,
    partial<RunnerHostRepository>({
      find: async () => aHost({ at: now, sandboxes: [...stored.keys()] }),
    }),
    placements,
    DRAIN_POLICY,
    { generate: () => 'sandbox_other' },
    sandboxTokens(),
    { now: () => now, sleep: async () => {} },
    logger,
    { of: async () => null, exists: async () => true },
    entriesApart(() => now).apart,
  );

  const ordered: string[] = [];
  const orders = async (): Promise<Answer> => {
    ordered.push((await builds.request(ORDER, now)).id);
    return 'ordered';
  };
  const latest = (): string => ordered[ordered.length - 1] ?? '';
  const says = async (
    id: string,
    outcome: 'built' | 'failed',
  ): Promise<null> => {
    await builds.report(
      id,
      POOL,
      HOST_ID.value,
      {
        outcome,
        error: outcome === 'failed' ? 'npm ci failed' : null,
        timings: {},
      },
      now,
    );
    return null;
  };
  const doing: Partial<Record<Step, () => Promise<Answer | null>>> = {
    'someone orders the base': orders,
    'a host takes it': async () => {
      await service.startWarm(latest(), HOST_ID.value, OFFER, now);
      return null;
    },
    'its host says it is built': () => says(latest(), 'built'),
    'its host says it failed': () => says(latest(), 'failed'),
    'the host of the first order says it is built': () =>
      says(ordered[0] ?? '', 'built'),
    'its host loses it': async () => {
      await service.droppedBy(HOST_ID, SandboxId.of(latest()), now);
      return null;
    },
    'Spotlight clears up': async () => {
      await service.drainIdle(now);
      return null;
    },
  };

  await orders();

  const all: Outcome[] = [];

  for (const step of history) {
    now = new Date(now.getTime() + (PASSES[step] ?? 0));
    const act = doing[step];
    const answer = act ? await answered(act) : null;
    const read = await Promise.all(
      ordered.map((id) => builds.find(id, POOL, now)),
    );

    all.push({ answer, builds: read.map((each) => each && stateOf(each)) });
  }

  return all;
};

oracleProperty({
  id: 'sandbox-base-builds',
  law: {
    statement:
      'An ordered base is building until its host says how it ended, and no later word changes that. It fails when no host takes it within 15 minutes of the order, when its host says nothing within 2 hours of taking it, or when its host loses the sandbox before that. Whoever ordered it sees so from that moment on, whether Spotlight cleared up in between or not. While it builds, nobody can order the same name again. Once it is built, nobody can for 24 hours. Once it failed, anybody can at once, and a late word of the host of the first order changes nothing about the new build. Spotlight knows a build no more when it clears up a day after its sandbox was gone, never while the name is held.',
    authority:
      "base-build.vo.spec.ts: 'fails when no host takes it within 15 minutes of the order', 'fails when no host reports it within 2 hours of taking it, counted from the take', 'keeps an ended build as it ended' and 'holds its name in its store for 24 hours once built'. base-builds.service.spec.ts: 'takes the name again once the build of it failed', 'refuses a name that the store already holds as a built base' and 'still finds a build, and holds its name, once its host lost the drained sandbox'. host-base-builds.e2e-spec.ts: 'records a built report with its timings, drains the sandbox, and refuses a second report' and 'fails a build whose sandbox the host lost, so the name can be built again'. sandbox.aggregate.spec.ts: 'is purged once it has been gone for a day, not before'.",
    limits:
      'One name in one store, ordered by one pool with one host that stays online. At most three steps after the order, or three after a host took it. No history is long enough to clear up a built base a day after its sandbox was gone. No two steps happen at once. That the database refuses a second build of a name while one is stored as building is written into the fake; host-base-builds.e2e-spec.ts races two orders on the real index. An order that arrives between the end of a build and its check for built names is not here.',
  },
  owns: [
    'src/contexts/runners/application/services/base-builds.service.ts#BaseBuilds.request',
    'src/contexts/runners/application/services/base-builds.service.ts#BaseBuilds.find',
    'src/contexts/runners/application/services/base-builds.service.ts#BaseBuilds.report',
    'src/contexts/runners/application/services/base-builds.service.ts#BaseBuilds.endTimedOutBuildOf',
    'src/contexts/runners/application/services/base-builds.service.ts#BaseBuilds.refuseBuiltBase',
    'src/contexts/runners/domain/value-objects/base-build.vo.ts#BaseBuild.at',
    'src/contexts/runners/domain/value-objects/base-build.vo.ts#BaseBuild.ended',
    'src/contexts/runners/domain/value-objects/base-build.vo.ts#BaseBuild.claimed',
    'src/contexts/runners/domain/value-objects/base-build.vo.ts#BaseBuild.builtNamesHeldAfter',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.endBase',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.endedWhenBaseTimedOut',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.baseAt',
  ],
  histories: HISTORIES,
  label: (history) => history.join('; '),
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('steps', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'steps',
      'what each order says, and how each build reads after it',
      seen(observations, 'steps'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a build reads as built before its host says so',
      law: 'what each order says, and how each build reads after it',
      history: { enumerated: 0 },
      corrupt: saying('steps', [{ answer: null, builds: ['built'] }]),
    },
  ],
});
