// Which runner gets the secrets of a run, and which attempt may still have them injected in a tool call, however the run is claimed, put back, lost and ended.
//
//   claimed, fetched, put back on the same attempt, claimed by a runner with an egress of its own   // → the second runner gets the values, the first none
//   claimed, put back while its egress fetches, claimed again                                       // → the first runner gets nothing, the second the values
//   the same, and the second runner fetches before the first one is answered                        // → the values stay sealed to the second one
//   claimed, fetched, lease expired, claimed again; the lost lease is heard of only now             // → the second runner still gets the values
//   claimed, fetched, another key asks with the same token                                          // → no values, unless both are one shared egress
//   claimed, fetched, ended                                                                         // → nobody gets a value any more
import type { RunnerClaimantsPort } from '@runners/application/ports/runner-claimants.port';
import type { RunnersPort } from '@runners/application/ports/runners.port';
import type { ReviewWorkPort } from '@runs/application/ports/review-work.port';
import { ClaimsTaken } from '@runs/application/services/claims-taken.service';
import { EgressSecretFetches } from '@runs/application/services/egress-secret-fetches.service';
import { RunCredentials } from '@runs/application/services/run-credentials.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  claimer,
  leaseEndOf,
  orderedFor,
} from '@runs/domain/aggregates/run.fake-spec';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { runsSubscribers } from '@runs/presentation/events/runs.subscribers';
import type { InjectedSecrets } from '@secrets/application/contracts/injected-secrets.contract';
import type { BoundSecretsPort } from '@secrets/application/ports/bound-secrets.port';
import type { SecretSealingPort } from '@secrets/application/ports/secret-sealing.port';
import { RunGrantEndings } from '@secrets/application/services/run-grant-endings.service';
import { RunGrantsChanges } from '@secrets/application/services/run-grants-changes';
import { RunSecretFetches } from '@secrets/application/services/run-secret-fetches.service';
import { SecretInjection } from '@secrets/application/services/secret-injection.service';
import {
  InMemoryGrants,
  InMemorySecrets,
  saveSecret,
  transaction,
  WORKSPACE,
} from '@secrets/testing/secrets.fakes.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const START = Date.parse('2026-12-26T09:00:00.000Z');

const RUN = RunId.of('run_1');

const URL_OF_TOOL = 'https://mcp.linear.app/graphql';

// What becomes of the run.
const TURNS = ['claimed', 'put back', 'lost', 'ended'] as const;

type Turn = (typeof TURNS)[number];

// A fetch that takes a while: Spotlight sees that the runner holds the run, records which egress fetched, and answers.
const SLOWLY = ['starts to fetch', 'is recorded', 'is answered'] as const;

type Step =
  | Turn
  | (typeof SLOWLY)[number]
  | 'events'
  | 'fetched'
  | 'an old hand-back';

// Which egress the runners have: each one of its own, all one shared egress, or a shared one first and one of its own after.
const EGRESSES = ['own', 'shared', 'shared, then own'] as const;

interface History {
  readonly egress: (typeof EGRESSES)[number];
  readonly steps: readonly Step[];
}

interface Life {
  readonly state: 'queued' | 'claimed' | 'ended';
  readonly attempt: number;
  // How many runners claimed the run so far. The last one holds it while it is claimed.
  readonly runners: number;
  readonly losses: number;
}

const QUEUED: Life = { state: 'queued', attempt: 1, runners: 0, losses: 0 };

// The life of a run after this turn, or null where the turn cannot happen.
const after = (life: Life | null, turn: Turn): Life | null => {
  if (life === null || life.state === 'ended') {
    return null;
  }

  switch (turn) {
    case 'claimed':
      return life.state === 'queued'
        ? { ...life, state: 'claimed', runners: life.runners + 1 }
        : null;
    case 'put back':
      return life.state === 'claimed' ? { ...life, state: 'queued' } : null;
    case 'lost':
      return life.state === 'claimed' && life.losses < 2
        ? {
            ...life,
            state: 'queued',
            attempt: life.attempt + 1,
            losses: life.losses + 1,
          }
        : null;
    case 'ended':
      return { ...life, state: 'ended' };
  }
};

const isTurn = (step: Step): step is Turn =>
  TURNS.some((turn) => turn === step);

const through = (life: Life, step: Step): Life | null => {
  if (isTurn(step)) {
    return after(life, step);
  }

  switch (step) {
    case 'fetched':
    case 'starts to fetch':
      return life.state === 'claimed' ? life : null;
    case 'an old hand-back':
      return life.attempt > 1 ? life : null;
    case 'events':
    case 'is recorded':
    case 'is answered':
      return life;
  }
};

const MOST_STEPS = 5;

// Every order of up to five steps, with one slow fetch between them that starts at any of them and may never be answered.
const possible = (
  life: Life,
  most: number,
  slow: number,
  last: Step | null,
): readonly (readonly Step[])[] => {
  const quick: readonly Step[] =
    most === 0
      ? []
      : ([...TURNS, 'events', 'fetched', 'an old hand-back'] as const).filter(
          (step) =>
            step !== last || (step !== 'events' && step !== 'an old hand-back'),
        );

  return [
    [],
    ...[...quick, ...SLOWLY.slice(slow, slow + 1)].flatMap((step) => {
      const next = through(life, step);
      const slower = SLOWLY.some((each) => each === step);

      return next === null
        ? []
        : possible(
            next,
            slower ? most : most - 1,
            slower ? slow + 1 : slow,
            step,
          ).map((rest) => [step, ...rest]);
    }),
  ];
};

const HISTORIES: readonly History[] = possible(QUEUED, MOST_STEPS, 0, null)
  .filter((steps) => steps.length > 0)
  .flatMap((steps) => EGRESSES.map((egress) => ({ egress, steps })));

interface Seen {
  // Per step that answers a fetch: whether the runner that asked for the secrets got them.
  readonly fetched: readonly (boolean | null)[];
  // Before anybody asks again: whether another key gets them with the token of the runner that holds the run, once the egress of that runner fetched.
  readonly otherKeyFirst: boolean | null;
  // At the end, per runner in the order in which they claimed: whether it gets the values.
  readonly runners: readonly boolean[];
  // Whether another key gets them with the token of the runner that holds the run.
  readonly anotherKey: boolean | null;
  // Per attempt, once every event has arrived: whether a tool call of it still has them injected. Null while the run waits for a runner.
  readonly attempts: readonly (boolean | null)[];
}

const isShared = (egress: History['egress'], runner: number): boolean =>
  egress === 'shared' || (egress === 'shared, then own' && runner === 1);

const expectedOf = ({ egress, steps }: History): Seen => {
  let life: Life = QUEUED;
  let slow = 0;
  let sealedTo = 0;
  const fetched: (boolean | null)[] = [];

  for (const step of steps) {
    life = through(life, step) ?? life;

    // Which runner holds the run now, or none.
    const holding = life.state === 'claimed' ? life.runners : 0;

    if (step === 'starts to fetch') {
      slow = holding;
    }

    if (step === 'fetched' || (step === 'is recorded' && slow === holding)) {
      sealedTo = holding;
    }

    // A fetch gives the values only to a runner that still holds the run once they are read.
    fetched.push(
      step === 'fetched'
        ? true
        : step === 'is answered'
          ? slow === holding
          : null,
    );
  }

  const { state, attempt, runners } = life;

  return {
    fetched,
    otherKeyFirst:
      state === 'claimed' && sealedTo === runners
        ? isShared(egress, runners)
        : null,
    runners: Array.from(
      { length: runners },
      (_, at) => state === 'claimed' && at + 1 === runners,
    ),
    anotherKey: state === 'claimed' ? isShared(egress, runners) : null,
    attempts: Array.from({ length: attempt }, (_, at) =>
      at + 1 < attempt || state === 'ended'
        ? false
        : state === 'claimed'
          ? true
          : null,
    ),
  };
};

const sealing: SecretSealingPort = {
  recipientOf: (key) => ({ key }),
  seal: (_value, { key }) => `sealed for ${key}`,
};

const injects = async (
  call: () => Promise<InjectedSecrets>,
): Promise<boolean> => {
  try {
    return (await call()).injected.length === 1;
  } catch (error) {
    if (error instanceof DomainError) {
      return false;
    }
    throw error;
  }
};

const walked = async ({ egress, steps }: History): Promise<Seen> => {
  let now = new Date(START);
  const clock = { now: () => now, sleep: async () => {} };
  let stored = Run.enqueue({
    id: RUN,
    workspaceId: WORKSPACE,
    harness: HarnessId.of('claude-code'),
    ...orderedFor.spec(),
    spec: RunSpec.of({
      command: { executable: 'claude-agent-acp', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 4_000 },
      resume: {},
      injectedSecrets: ['LINEAR_API_KEY'],
    }),
  });
  const pending: DomainEvent[] = [...stored.pullEvents()];
  const runs = partial<RunRepository>({
    findById: async () => stored,
    findLocked: async () => stored,
    save: async (run: Run) => {
      pending.push(...run.pullEvents());
      stored = run;
    },
  });

  const secrets = new InMemorySecrets();
  await saveSecret(secrets, 'secret_linear', {
    bindings: [{ host: 'mcp.linear.app', prefix: 'Bearer ' }],
  });

  const granted = new InMemoryGrants();
  const changes = new RunGrantsChanges(granted);
  const grants = new RunGrantEndings(changes, clock);
  const injection = new SecretInjection(granted, changes, secrets);
  const sealed = new RunSecretFetches(changes, secrets, sealing);
  // Where the slow fetch waits until its next step.
  const gate = { open: () => {}, reached: () => {} };
  let slowly = false;
  const stop = () =>
    new Promise<void>((resolve) => {
      gate.open = resolve;
      gate.reached();
    });
  const fetches = new EgressSecretFetches(
    runs,
    {
      fetchSecrets: async (request, whileHeld) => {
        const isSlow = slowly;
        slowly = false;

        if (!isSlow) {
          return sealed.fetchSecrets(request, whileHeld);
        }

        await stop();
        try {
          return await sealed.fetchSecrets(request, whileHeld);
        } finally {
          await stop();
        }
      },
    },
    grants,
    { hosts: () => [] },
    partial<RunnerClaimantsPort>({ mayUseSecrets: async () => true }),
    partial<BoundSecretsPort>({}),
    transaction,
  );
  const taken = new ClaimsTaken(
    runs,
    partial<ReviewWorkPort>({}),
    partial<RunnersPort>({ release: async () => {} }),
    clock,
    partial<LoggerPort>({ info: () => {} }),
    grants,
    transaction,
  );
  const hearing = runsSubscribers(
    partial<Parameters<typeof runsSubscribers>[0]>({
      credentials: new RunCredentials(grants),
    }),
  ).filter(({ name }) => name.includes('secret'));
  const heard = async () => {
    for (const event of pending.splice(0)) {
      for (const each of hearing) {
        if (each.kinds.includes(event.kind)) {
          await each.handle(event, { id: 'event', recordedAt: now });
        }
      }
    }
  };

  let claims = 0;
  const holder = () => RunnerId.of(`runner_${claims}`);

  async function happens(turn: Turn): Promise<void> {
    now = new Date(now.getTime() + 1_000);

    switch (turn) {
      case 'claimed':
        claims += 1;
        // After a lost lease a runner may claim the run only a while later.
        now = new Date(now.getTime() + 60 * 60_000);
        await runs.save(stored.claim(claimer(holder(), WORKSPACE.value), now));
        return;
      case 'put back':
        await taken.putBack(stored, holder(), 'it may not use secrets');
        return;
      case 'lost':
        now = leaseEndOf(stored);
        await runs.save(stored.expireLease(now));
        return;
      case 'ended':
        await runs.save(
          stored.state === 'queued'
            ? stored.cancel('no longer wanted', now).run
            : stored.complete(
                holder(),
                RunOutcome.of({ exitCode: ExitCode.of(0), failed: false }),
                HandoverReport.none(),
                now,
              ),
        );
    }
  }

  const gets = async (runner: number, key: string): Promise<boolean> => {
    try {
      const answer = await fetches.fetchFor(
        {
          runnerId: `runner_${runner}`,
          workspaceId: WORKSPACE.value,
          work: { kind: 'run', id: RUN.value },
          sharedEgress: isShared(egress, runner) ? 'egress_1' : null,
        },
        key,
      );

      return answer.secrets.some(
        (each) =>
          each.secret === 'LINEAR_API_KEY' &&
          each.sealed === `sealed for ${key}`,
      );
    } catch (error) {
      if (error instanceof DomainError) {
        return false;
      }
      throw error;
    }
  };

  const fetched: (boolean | null)[] = [];
  let slow: Promise<boolean> = Promise.resolve(false);
  let sealedTo = 0;
  let asking = 0;
  const holds = (runner: number) =>
    stored.state === 'claimed' && claims === runner;
  // Lets the slow fetch go on, until it waits again or is answered.
  const goesOn = async () => {
    const reached = new Promise<void>((resolve) => {
      gate.reached = resolve;
    });
    gate.open();
    await Promise.race([reached, slow]);
  };

  for (const step of steps) {
    let answer: boolean | null = null;

    if (isTurn(step)) {
      await happens(step);
    } else if (step === 'events') {
      await heard();
    } else if (step === 'an old hand-back') {
      await grants.handedBack({
        workspaceId: WORKSPACE.value,
        runId: RUN.value,
        attempt: stored.attempt.number - 1,
      });
    } else if (step === 'fetched') {
      answer = await gets(claims, `key_${claims}`);
      sealedTo = claims;
    } else if (step === 'starts to fetch') {
      asking = claims;
      slowly = true;
      slow = gets(asking, `key_${asking}`);
      await goesOn();
    } else if (step === 'is recorded') {
      sealedTo = holds(asking) ? asking : sealedTo;
      await goesOn();
    } else {
      gate.open();
      answer = await slow;
    }

    fetched.push(answer);
  }

  const otherKeyFirst = holds(sealedTo)
    ? await gets(claims, 'a stolen key')
    : null;
  const runners: boolean[] = [];

  for (let runner = 1; runner <= claims; runner += 1) {
    runners.push(await gets(runner, `key_${runner}`));
  }

  const anotherKey =
    stored.state === 'claimed' ? await gets(claims, 'another key') : null;
  const again = [...pending];

  await heard();
  pending.push(...again);
  await heard();

  const attempts: (boolean | null)[] = [];

  for (let attempt = 1; attempt <= stored.attempt.number; attempt += 1) {
    const call = {
      workspaceId: WORKSPACE.value,
      runId: RUN.value,
      attempt,
      secrets: ['LINEAR_API_KEY'],
      url: URL_OF_TOOL,
    };

    if (attempt === stored.attempt.number && stored.state === 'queued') {
      attempts.push(null);
      continue;
    }

    // What its egress fetched is granted already. A call of an attempt that is over also asks for a new grant.
    const first = await injects(() => injection.forRun(call));

    attempts.push(
      first ||
        (!(attempt === stored.attempt.number && stored.state === 'claimed') &&
          (await injects(async () => {
            await injection.grant(call);
            return injection.forRun(call);
          }))),
    );
  }

  return { fetched, otherKeyFirst, runners, anotherKey, attempts };
};

const LAW = 'who gets the values';

const at = (egress: History['egress'], ...steps: readonly Step[]): number =>
  HISTORIES.findIndex(
    (each) => each.egress === egress && each.steps.join() === steps.join(),
  );

oracleProperty({
  id: 'runner-that-gets-the-secrets',
  law: {
    statement:
      'While a runner holds a run, its egress gets the secrets that the run injects, whatever happened to the run before: also when another runner claimed the same attempt first, fetched the secrets and gave the run back, and also when the egress of that other runner is still fetching. A runner that does not hold the run any more gets none, also when it loses the run while its egress fetches, and what it asked for changes nothing for the next runner. From the moment that the egress of the runner that holds the run has fetched, the secrets are sealed to that egress for as long as the runner holds the run: another key gets none, unless both keys are of one shared egress. A tool call that Spotlight makes for the run has the secrets injected on the attempt that a runner holds. Once Spotlight has heard that an attempt lost its runner or that the run ended, a tool call of an earlier attempt, or of the run that ended, has none. It does not matter how late or how often Spotlight hears of it, or that an earlier attempt was given back.',
    authority:
      "run-grants.aggregate.spec.ts: 'pins the recipient a lease first fetches for, answering it again and rejecting any other', 'pins a shared egress, not its key, so another node of that egress can fetch again', 'seals to another recipient once the runner gave the run back on the same attempt', 'keeps a later lease when an earlier one is lost' and 'releases every grant once its run ends, and grants and fetches nothing after, whatever the lease'. claims-taken.service.spec.ts: 'puts a run back in the queue on the same attempt, lets its runner go and says why'. fetch-run-secrets.handler.spec.ts: 'fetches nothing for a run another runner leases, or one in another workspace' and 'hands out nothing, and leaves what the next runner fetched as it is'.",
    limits:
      'One run with one secret bound to one host, up to five steps and at most two lost leases, and each runner claims once. A runner that lost the run stays authorized here, while a real one is let go. One fetch of each history can be slow: anything can happen to the run between the moment Spotlight sees that the runner holds it, the moment the fetch is recorded, and the answer, which may never come. Other fetches happen at once, and two slow ones never overlap. That the run cannot change while a fetch is recorded, and that a run and its grants change together when a runner gives it back, is not here, because the repositories are in memory (run-secret-fetch-races.e2e-spec.ts, claims-taken.service.spec.ts). Until Spotlight hears of a lost lease, a tool call of that attempt can still have the secrets injected; the last look comes after every event arrived twice. What a tool call gets while the run waits in the queue is not here, and neither are suspended runs, a run that waits for a usage limit, an operator that takes the permission away (pools-that-take-secrets), real values in the sandbox, and the week after which the grants of an ended run are purged. Egress keeps what it fetched until it hears that the run is not active. No two egresses have the same key here, so a shared egress that has the key of a sidecar is not here (run-grants.aggregate.spec.ts). A late fetch also ends the grants of an attempt that is over, before Spotlight hears of it in an event; after the event nobody can see a difference, so only fetch-run-secrets.handler.spec.ts checks that.',
  },
  owns: [
    'src/contexts/secrets/domain/aggregates/run-grants.aggregate.ts#RunGrants.grant',
    'src/contexts/secrets/domain/aggregates/run-grants.aggregate.ts#RunGrants.allows',
    'src/contexts/secrets/domain/aggregates/run-grants.aggregate.ts#RunGrants.recordFetch',
    'src/contexts/secrets/domain/aggregates/run-grants.aggregate.ts#RunGrants.handBack',
    'src/contexts/secrets/domain/aggregates/run-grants.aggregate.ts#RunGrants.loseLease',
    'src/contexts/secrets/domain/aggregates/run-grants.aggregate.ts#RunGrants.end',
    'src/contexts/secrets/domain/value-objects/secret-fetcher.vo.ts#SecretFetcher.matches',
    'src/contexts/secrets/application/services/run-grant-endings.service.ts#RunGrantEndings.leaseLost',
    'src/contexts/secrets/application/services/run-grant-endings.service.ts#RunGrantEndings.handedBack',
    'src/contexts/secrets/application/services/run-grant-endings.service.ts#RunGrantEndings.endedFor',
    'src/contexts/runs/application/services/egress-secret-fetches.service.ts#EgressSecretFetches.fetchFor',
    'src/contexts/runs/application/services/claims-taken.service.ts#ClaimsTaken.putBack',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.isOpenOn',
  ],
  histories: HISTORIES,
  label: ({ egress, steps }: History) => `${egress}: ${steps.join(' → ')}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('seen', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('seen', LAW, seen(observations, 'seen'), expected) ??
    pass,
  calibrations: [
    {
      name: 'the runner that holds a run that was put back gets nothing',
      law: LAW,
      history: {
        enumerated: at('own', 'claimed', 'fetched', 'put back', 'claimed'),
      },
      corrupt: saying('seen', {
        fetched: [null, true, null, null],
        otherKeyFirst: null,
        runners: [false, false],
        anotherKey: false,
        attempts: [true],
      }),
    },
    {
      name: 'a runner that gave the run back still gets the values',
      law: LAW,
      history: { enumerated: at('own', 'claimed', 'fetched', 'put back') },
      corrupt: saying('seen', {
        fetched: [null, true, null],
        otherKeyFirst: null,
        runners: [true],
        anotherKey: null,
        attempts: [null],
      }),
    },
    {
      name: 'a tool call of a lost attempt still has the secret injected',
      law: LAW,
      history: { enumerated: at('shared', 'claimed', 'lost', 'claimed') },
      corrupt: saying('seen', {
        fetched: [null, null, null],
        otherKeyFirst: null,
        runners: [false, true],
        anotherKey: true,
        attempts: [true, true],
      }),
    },
    {
      name: 'the late fetch of a runner that gave the run back opens the seal of the next one',
      law: LAW,
      history: {
        enumerated: at(
          'own',
          'claimed',
          'starts to fetch',
          'is recorded',
          'put back',
          'claimed',
          'fetched',
          'is answered',
        ),
      },
      corrupt: saying('seen', {
        fetched: [null, null, null, null, null, true, false],
        otherKeyFirst: true,
        runners: [false, false],
        anotherKey: true,
        attempts: [true],
      }),
    },
  ],
});
