// A request that Spotlight cannot send itself, because its address is inside a customer's network: a host there takes it, fetches the secrets it names, sends it, and says what came back.
//
//   Ada's host takes it, Ada's host answers, the caller asks         // → the answer
//   Ada's host takes it, Bob's host answers                          // → refused, as it is not Bob's
//   Ada's host takes it, the caller gives up, Ada's host answers     // → too late, and nothing of it is kept
import { createHash } from 'node:crypto';

import type { HostCredentials } from '@runners/application/ports/runner-authenticator.port';
import type { RunnersPort } from '@runners/application/ports/runners.port';
import { ClaimHostCallHandler } from '@runs/application/commands/handlers/claim-host-call.handler';
import { RecordHostCallResponseHandler } from '@runs/application/commands/handlers/record-host-call-response.handler';
import { RedeemCallSecretsHandler } from '@runs/application/commands/handlers/redeem-call-secrets.handler';
import {
  ClaimHostCallCommand,
  RecordHostCallResponseCommand,
  RedeemCallSecretsCommand,
} from '@runs/application/commands/host-call.commands';
import type { LongPoll } from '@runs/application/services/long-poll';
import { NetworkCallClaims } from '@runs/application/services/network-call-claims.service';
import { NetworkCalls } from '@runs/application/services/network-calls.service';
import { NetworkCall } from '@runs/domain/aggregates/network-call.aggregate';
import { NetworkCallVersionConflictError } from '@runs/domain/exceptions/network-call-version-conflict.error';
import type {
  NetworkCallPlace,
  NetworkCallRepository,
} from '@runs/domain/repositories/network-call.repository';
import type { NetworkCallId } from '@runs/domain/value-objects/network-call-id.vo';
import type { CallSecretFetch } from '@secrets/application/ports/call-secret-fetches.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { walksFrom } from './walks';

const SECOND = 1_000;
const WEEK = 7 * 24 * 60 * 60 * SECOND;
const START = Date.parse('2026-12-01T09:00:00.000Z');
const EXPIRES_AFTER = 15 * SECOND;

// Ada and Bob have hosts in the network of the call. Cat's is in the same workspace and not in that network, and Dan's is in such a network of another workspace.
const HOSTS = {
  Ada: { workspace: 'ws_1', label: 'vpc' },
  Bob: { workspace: 'ws_1', label: 'vpc' },
  Cat: { workspace: 'ws_1', label: 'office' },
  Dan: { workspace: 'ws_2', label: 'vpc' },
} as const;

type Host = keyof typeof HOSTS;

const STEPS = [
  'Ada takes it',
  'Bob takes it',
  'Cat takes it',
  'Dan takes it',
  'Bob takes it as Ada',
  'a stranger takes it',
  'Ada fetches its secrets',
  'Bob fetches its secrets',
  'Bob fetches its secrets with the token of Ada',
  'Ada fetches its secrets without a token',
  'Ada answers',
  'Bob answers',
  'Dan answers',
  'Bob answers as Ada',
  'Dan answers as Ada',
  'a stranger answers as Ada',
  'a person deletes the host of Ada',
  'the caller asks',
  'the caller waits no longer',
  'Spotlight clears up',
  '5 seconds pass',
  'a week less 5 seconds passes',
] as const;

type Step = (typeof STEPS)[number];

type Kind = 'waiting' | 'claimed' | 'answered' | 'expired' | 'cancelled';

interface Facts {
  readonly kind: Kind | 'gone';
  readonly by: Host | null;
  readonly fetched: boolean;
  // A person deleted Ada's host while it had the call.
  readonly isDeleted: boolean;
  // Seconds since it was queued, and since it was over.
  readonly age: number;
  readonly over: number | null;
}

interface After {
  readonly facts: Facts;
  readonly says: string;
}

const QUEUED: Facts = {
  kind: 'waiting',
  by: null,
  fetched: false,
  isDeleted: false,
  age: 0,
  over: null,
};

const isOpen = ({ kind }: Facts): boolean =>
  kind === 'waiting' || kind === 'claimed';

const isLate = (facts: Facts): boolean =>
  isOpen(facts) && facts.age >= EXPIRES_AFTER / SECOND;

const gaveNoAnswer = (facts: Facts): boolean =>
  facts.kind === 'expired' || facts.kind === 'cancelled' || isLate(facts);

const whatTheCallerHears = (facts: Facts): string =>
  facts.kind === 'gone'
    ? 'unknown'
    : facts.kind === 'answered'
      ? `answered: from ${facts.by}`
      : gaveNoAnswer(facts)
        ? facts.by === null
          ? 'no host took it'
          : 'a host took it and did not answer'
        : 'waiting';

const passes = (facts: Facts, seconds: number): Facts => ({
  ...facts,
  age: facts.age + seconds,
  over: facts.over === null ? null : facts.over + seconds,
});

const takes = (facts: Facts, by: Host): After =>
  facts.kind === 'waiting' && !isLate(facts) && (by === 'Ada' || by === 'Bob')
    ? {
        facts: { ...facts, kind: 'claimed', by },
        says: 'takes it, with a token',
      }
    : { facts, says: 'nothing' };

const fetches = (facts: Facts, host: Host, token: Host | null): After => {
  // Only the token that the call was given to its host with is good, so nobody learns more without it.
  if (facts.kind === 'gone' || token === null || token !== facts.by) {
    return { facts, says: 'unauthorized' };
  }
  if (gaveNoAnswer(facts)) {
    return { facts, says: 'expired' };
  }
  if (facts.kind !== 'claimed' || host !== facts.by || facts.fetched) {
    return { facts, says: 'taken' };
  }

  return { facts: { ...facts, fetched: true }, says: `sealed for ${host}` };
};

const answers = (facts: Facts, from: Host): After => {
  if (facts.kind === 'gone' || HOSTS[from].workspace !== 'ws_1') {
    return { facts, says: 'unknown' };
  }
  if (facts.kind !== 'claimed' || isLate(facts)) {
    return { facts, says: 'completed' };
  }

  return facts.by === from
    ? { facts: { ...facts, kind: 'answered', over: 0 }, says: 'answered' }
    : { facts, says: 'not-theirs' };
};

const after = (facts: Facts, step: Step): After => {
  switch (step) {
    case 'Ada takes it':
      return facts.isDeleted
        ? { facts, says: 'host-unreported' }
        : takes(facts, 'Ada');
    case 'Bob takes it':
      return takes(facts, 'Bob');
    case 'Cat takes it':
      return takes(facts, 'Cat');
    case 'Dan takes it':
      return takes(facts, 'Dan');
    case 'Bob takes it as Ada':
      return { facts, says: 'host-unreported' };
    case 'a stranger takes it':
    case 'a stranger answers as Ada':
      return { facts, says: 'unauthorized' };
    case 'Ada fetches its secrets':
      return fetches(facts, 'Ada', 'Ada');
    case 'Bob fetches its secrets':
      return fetches(facts, 'Bob', 'Bob');
    case 'Bob fetches its secrets with the token of Ada':
      return fetches(facts, 'Bob', 'Ada');
    case 'Ada fetches its secrets without a token':
      return fetches(facts, 'Ada', null);
    case 'Ada answers':
      return answers(facts, 'Ada');
    case 'Bob answers':
      return answers(facts, 'Bob');
    case 'Bob answers as Ada':
      return { facts, says: facts.kind === 'gone' ? 'unknown' : 'not-theirs' };
    case 'Dan answers':
    case 'Dan answers as Ada':
      return answers(facts, 'Dan');
    case 'a person deletes the host of Ada':
      return { facts: { ...facts, isDeleted: true }, says: 'done' };
    case 'the caller asks':
      return { facts, says: whatTheCallerHears(facts) };
    case 'the caller waits no longer': {
      const left: Facts = !isOpen(facts)
        ? facts
        : { ...facts, kind: isLate(facts) ? 'expired' : 'cancelled', over: 0 };

      return { facts: left, says: whatTheCallerHears(left) };
    }
    case 'Spotlight clears up':
      return {
        facts: isLate(facts)
          ? { ...facts, kind: 'expired', over: 0 }
          : facts.over !== null && facts.over >= WEEK / SECOND
            ? { ...QUEUED, kind: 'gone', age: WEEK / SECOND }
            : facts,
        says: 'done',
      };
    case '5 seconds pass':
      return { facts: passes(facts, 5), says: 'done' };
    case 'a week less 5 seconds passes':
      return { facts: passes(facts, WEEK / SECOND - 5), says: 'done' };
  }
};

const isTime = (step: Step): boolean =>
  step === '5 seconds pass' || step === 'a week less 5 seconds passes';

const DELETES: Step = 'a person deletes the host of Ada';

const mayCome = (facts: Facts, step: Step): boolean =>
  step === DELETES
    ? facts.kind === 'claimed' && facts.by === 'Ada' && !facts.isDeleted
    : // Nobody else has the name of a host that is gone, so this answer would count.
      step !== 'Bob answers as Ada' || !facts.isDeleted;

const takesIt = (step: Step): boolean => step.includes(' takes it');

interface History {
  readonly steps: readonly Step[];
  readonly last: Step;
  // What another server does between the moment that the last request read the call and the moment that it writes.
  readonly meanwhile: Step | null;
}

// Every state: until it is over, up to its last second and past it, and then up to a week later and past that.
const WALKS = walksFrom<Facts, Step>({
  start: QUEUED,
  steps: STEPS,
  after: (facts, step) => {
    const ends =
      facts.over === null
        ? step !== '5 seconds pass' || facts.age >= EXPIRES_AFTER / SECOND
        : facts.over !== (step === '5 seconds pass' ? WEEK / SECOND - 5 : 0);

    return (isTime(step) && ends) || !mayCome(facts, step)
      ? null
      : after(facts, step).facts;
  },
  facts: ({ kind, by, fetched, isDeleted, age, over }) => [
    kind,
    by,
    fetched,
    isDeleted,
    over === null ? age : null,
    over,
  ],
  apart: ({ kind, by, fetched, isDeleted, age, over }) => [
    kind,
    by,
    fetched,
    isDeleted && over === null,
    over === null ? age : null,
    over,
  ],
});

const histories = WALKS.flatMap(({ steps, state }) =>
  STEPS.filter((last) => mayCome(state, last)).flatMap((last): History[] => [
    { steps, last, meanwhile: null },
    // The row stays locked from the moment that a host finds a waiting call until it took it.
    ...(isTime(last) || takesIt(last) || last === DELETES
      ? []
      : STEPS.filter(
          (each) => !isTime(each) && each !== DELETES && mayCome(state, each),
        ).map((meanwhile) => ({
          steps,
          last,
          meanwhile,
        }))),
  ]),
);

const hashOf = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

const copied = (call: NetworkCall, version = call.version): NetworkCall =>
  NetworkCall.rehydrate({
    id: call.id,
    workspaceId: call.workspaceId,
    request: call.request,
    secrets: call.secrets,
    placement: call.placement,
    secretsClaim: call.secretsClaim,
    queuedAt: call.queuedAt,
    expiresAt: call.expiresAt,
    progress: call.progress,
    version,
  });

class InMemoryCalls implements NetworkCallRepository {
  readonly stored = new Map<string, NetworkCall>();

  // Runs once, before the next write.
  beforeSaving: (() => Promise<void>) | null = null;

  async add(call: NetworkCall): Promise<void> {
    this.stored.set(call.id.value, copied(call));
  }

  async save(call: NetworkCall): Promise<void> {
    const meanwhile = this.beforeSaving;

    this.beforeSaving = null;
    await meanwhile?.();

    if (this.stored.get(call.id.value)?.version !== call.version) {
      throw new NetworkCallVersionConflictError(call.id.value);
    }
    if (call.isDiscarded) {
      this.stored.delete(call.id.value);
    } else {
      this.stored.set(call.id.value, copied(call, call.version + 1));
    }
  }

  async find(id: NetworkCallId): Promise<NetworkCall | null> {
    const call = this.stored.get(id.value);

    return call ? copied(call) : null;
  }

  async expiringBy(
    now: Date,
    max: number,
    except: readonly string[],
  ): Promise<readonly NetworkCallPlace[]> {
    return [...this.stored.values()]
      .filter(
        (each) =>
          !each.isCompleted &&
          each.expiresAt <= now &&
          !except.includes(each.id.value),
      )
      .slice(0, max);
  }

  async completedBy(
    at: Date,
    max: number,
    except: readonly string[],
  ): Promise<readonly NetworkCallPlace[]> {
    return [...this.stored.values()]
      .filter(
        (each) =>
          each.completedAt !== null &&
          each.completedAt <= at &&
          !except.includes(each.id.value),
      )
      .slice(0, max);
  }

  async nextWaiting(
    workspaceId: WorkspaceId,
    offer: RunnerOffer,
    now: Date,
  ): Promise<NetworkCall | null> {
    const call = [...this.stored.values()].find(
      (each) =>
        each.workspaceId.equals(workspaceId) &&
        each.progress.kind === 'waiting' &&
        each.expiresAt > now &&
        each.placement.matches(offer),
    );

    return call ? copied(call) : null;
  }
}

const hostNamed = (bearer: string): Host | null =>
  bearer === 'Ada' || bearer === 'Bob' || bearer === 'Cat' || bearer === 'Dan'
    ? bearer
    : null;

const credentialOf = (name: string): HostCredentials => ({
  bearer: name,
  trust: undefined,
});

const aCall = async () => {
  let at = START;
  const clock = {
    now: () => new Date(at),
    sleep: async () => {
      throw new Error('nobody waits here');
    },
  };
  const calls = new InMemoryCalls();
  const entries = entriesApart(clock.now);
  const queue = new NetworkCalls(
    calls,
    { generate: () => 'call_1' },
    clock,
    entries.apart,
  );
  const authenticator = {
    authenticate: async ({ bearer }: HostCredentials) => {
      const host = hostNamed(bearer ?? '');

      return (
        host && {
          source: { kind: 'pool' as const, id: `pool of ${host}` },
          workspaceId: WorkspaceId.of(HOSTS[host].workspace),
          offer: RunnerOffer.of([HOSTS[host].label]),
          workingCopies: null,
        }
      );
    },
  };
  let issued = 0;
  const tokens = {
    issue: () => {
      const token = `token ${(issued += 1)}`;

      return { token, hash: hashOf(token) };
    },
    hash: hashOf,
  };
  const deleted = new Set<string>();
  // The pool that each host reports through.
  const poolOf = (host: string): string | null =>
    deleted.has(host) ? null : `pool of ${host.replace('host-of-', '')}`;
  const runners = partial<RunnersPort>({
    reports: async ({ id: pool }, host) => poolOf(host) === pool,
    isAnothersHost: async ({ id: pool }, host) =>
      poolOf(host) !== null && poolOf(host) !== pool,
  });
  const claim = new ClaimHostCallHandler(
    authenticator,
    runners,
    new NetworkCallClaims(calls, { inTransaction: (work) => work() }),
    clock,
    // One try, as a poll that finds nothing ends with nothing.
    partial<LongPoll>({ polled: async (attempt) => attempt() }),
    tokens,
  );
  const response = new RecordHostCallResponseHandler(
    authenticator,
    runners,
    calls,
    clock,
  );
  const redeem = new RedeemCallSecretsHandler(
    calls,
    {
      sealedForCall: async ({
        workspaceId,
        callId,
        secrets,
        recipient,
      }: CallSecretFetch) => ({
        secrets: secrets.map((secret) => ({
          secret,
          host: 'audit.internal',
          location: 'header',
          name: 'authorization',
          prefix: '',
          sealed:
            workspaceId === 'ws_1' && callId === 'call_1'
              ? `sealed for ${recipient}`
              : 'of another call',
        })),
        denied: [],
      }),
    },
    tokens,
    clock,
  );
  const id = await queue.queue(
    'ws_1',
    {
      method: 'POST',
      url: 'http://audit.internal/hook',
      headers: { 'x-audit': 'yes' },
      body: new Uint8Array([1, 2, 3]),
      timeoutMs: 10 * SECOND,
      secrets: ['AUDIT_TOKEN'],
      confidentialHeaders: [],
      runners: ['vpc'],
    },
    new Date(at + EXPIRES_AFTER),
  );
  // The token that each host was last given.
  const given = new Map<Host, string>();

  const taking = async (name: Host | 'nobody', as = name): Promise<string> => {
    const claimed = await claim.execute(
      new ClaimHostCallCommand(credentialOf(name), `host-of-${as}`),
    );

    if (claimed.outcome !== 'claimed') {
      return claimed.outcome;
    }
    const { call } = claimed;

    if (name !== 'nobody' && call.secretsToken !== null) {
      given.set(name, call.secretsToken);
    }

    return call.id === id &&
      call.body === Buffer.from([1, 2, 3]).toString('base64') &&
      call.headers['x-audit'] === 'yes' &&
      call.timeoutMs === Math.min(10 * SECOND, START + EXPIRES_AFTER - at)
      ? `takes it, ${call.secretsToken === null ? 'without' : 'with'} a token`
      : 'takes another call';
  };
  const fetching = async (host: Host, token: string): Promise<string> => {
    const fetched = await redeem.execute(
      new RedeemCallSecretsCommand(id, `host-of-${host}`, token, host),
    );

    return fetched.outcome === 'redeemed'
      ? fetched.secrets
          .map((each) =>
            each.secret === 'AUDIT_TOKEN' ? each.sealed : each.secret,
          )
          .join()
      : fetched.outcome;
  };
  const answering = async (
    credential: string,
    host: string,
  ): Promise<string> => {
    const { outcome } = await response.execute(
      new RecordHostCallResponseCommand(credentialOf(credential), id, {
        host: `host-of-${host}`,
        status: 200,
        headers: {},
        body: new TextEncoder().encode(`from ${host}`),
        ms: 12,
        error: null,
      }),
    );

    return outcome;
  };
  const heard = async (
    asking: () => ReturnType<NetworkCalls['stateOf']>,
  ): Promise<string> => {
    if (!calls.stored.has(id)) {
      return asking().then(
        () => 'known',
        () => 'unknown',
      );
    }
    const state = await asking();

    switch (state.kind) {
      case 'answered':
        return `answered: ${new TextDecoder().decode(state.response.body)}`;
      case 'waiting':
        return 'waiting';
      case 'expired':
        return state.claimed
          ? 'a host took it and did not answer'
          : 'no host took it';
    }
  };

  const doing = async (step: Step): Promise<string> => {
    switch (step) {
      case 'Ada takes it':
        return taking('Ada');
      case 'Bob takes it':
        return taking('Bob');
      case 'Cat takes it':
        return taking('Cat');
      case 'Dan takes it':
        return taking('Dan');
      case 'Bob takes it as Ada':
        return taking('Bob', 'Ada');
      case 'a stranger takes it':
        return taking('nobody');
      case 'Ada fetches its secrets':
        return fetching('Ada', given.get('Ada') ?? 'a guess');
      case 'Bob fetches its secrets':
        return fetching('Bob', given.get('Bob') ?? 'a guess');
      case 'Bob fetches its secrets with the token of Ada':
        return fetching('Bob', given.get('Ada') ?? 'a guess');
      case 'Ada fetches its secrets without a token':
        return fetching('Ada', '');
      case 'Ada answers':
        return answering('Ada', 'Ada');
      case 'Bob answers':
        return answering('Bob', 'Bob');
      case 'Dan answers':
        return answering('Dan', 'Dan');
      case 'Bob answers as Ada':
        return answering('Bob', 'Ada');
      case 'Dan answers as Ada':
        return answering('Dan', 'Ada');
      case 'a person deletes the host of Ada':
        deleted.add('host-of-Ada');
        return 'done';
      case 'a stranger answers as Ada':
        return answering('nobody', 'Ada');
      case 'the caller asks':
        return heard(() => queue.stateOf(id));
      case 'the caller waits no longer':
        return heard(() => queue.answered(id, clock.now()));
      case 'Spotlight clears up':
        await queue.expireDue();
        await queue.purgeCompleted();
        return 'done';
      case '5 seconds pass':
        at += 5 * SECOND;
        return 'done';
      case 'a week less 5 seconds passes':
        at += WEEK - 5 * SECOND;
        return 'done';
    }
  };

  return {
    calls,
    failures: entries.logged,
    doing,
    // What is stored in the end: of a call that is over, nothing of what was sent.
    kept: (): string => {
      const call = calls.stored.get(id);

      return call
        ? [
            call.progress.kind,
            call.request.isSpent ? 'nothing sent is kept' : 'to be sent',
          ].join(', ')
        : 'gone';
    },
    heard: () => heard(() => queue.stateOf(id)),
  };
};

const keptOf = ({ kind }: Facts): string =>
  kind === 'gone'
    ? 'gone'
    : `${kind}, ${kind === 'waiting' || kind === 'claimed' ? 'to be sent' : 'nothing sent is kept'}`;

const changes = (from: Facts, to: Facts): boolean =>
  JSON.stringify(from) !== JSON.stringify(to);

// What the last request hears when another one wrote first: a host that it came too late, and a caller how the call stands now.
const lostTo = (facts: Facts, step: Step): string =>
  step.includes('fetches')
    ? 'taken'
    : step.includes('answers')
      ? 'completed'
      : step === 'the caller waits no longer'
        ? whatTheCallerHears(facts)
        : 'done';

oracleProperty({
  id: 'runs-network-calls',
  law: {
    statement:
      'A network call is for one host: the first that asks from its workspace and its network, before it runs out. Only that host fetches its secrets, once, with the token it got, and only it answers, once, before the call runs out or its caller gives up, also when a person deleted it meanwhile. The caller hears that answer, or that none came and whether a host had taken the call, so that it may have been sent. Two requests that meet end as if the one that wrote first was alone, and the other hears so. Once it is over nothing that was sent is kept, and a week later nothing at all.',
    authority:
      "network-call.aggregate.ts: 'cannot be claimed', 'was already answered', 'expired before it was answered', 'is stored for a week after it completes'. network-call.repository.ts: 'Must lock the call it returns until the transaction ends, skipping locked calls.'",
    limits:
      'One call that names one secret and one label. Which of several calls goes first, the lock and the filter by label are the database’s, and the stand-in copies them: network-calls.e2e-spec.ts holds these. How long a host waits for a call is in runs-long-polls. The name of a host that a person deleted is nobody’s, so until the call runs out Spotlight does not tell who answers under it: that is left out. That a caller which goes on asking gets the answer is not tried, only what it hears at each moment.',
  },
  owns: [
    'src/contexts/runs/domain/aggregates/network-call.aggregate.ts#NetworkCall',
    'src/contexts/runs/application/services/network-calls.service.ts#NetworkCalls',
    'src/contexts/runs/application/services/network-call-claims.service.ts#NetworkCallClaims',
    'src/contexts/runs/application/commands/handlers/claim-host-call.handler.ts#ClaimHostCallHandler',
    'src/contexts/runs/application/commands/handlers/redeem-call-secrets.handler.ts#RedeemCallSecretsHandler',
    'src/contexts/runs/application/commands/handlers/record-host-call-response.handler.ts#RecordHostCallResponseHandler',
  ],
  histories,
  label: ({ steps, last, meanwhile }) =>
    `${[...steps, last].join(', ')}${meanwhile === null ? '' : `; meanwhile ${meanwhile}`}`,
  model: ({ steps, last, meanwhile }) => {
    const before = steps.reduce<Facts>(
      (facts, step) => after(facts, step).facts,
      QUEUED,
    );
    const alone = after(before, last);
    // Another request gets in between only where the last one writes something.
    const other =
      meanwhile !== null && changes(before, alone.facts)
        ? after(before, meanwhile)
        : null;
    const isLost = other !== null && changes(before, other.facts);
    const end = isLost ? other.facts : alone.facts;

    return {
      says: isLost ? lostTo(end, last) : alone.says,
      other: other?.says ?? 'none',
      kept: keptOf(end),
      heard: whatTheCallerHears(end),
    };
  },
  driver: noting(async ({ steps, last, meanwhile }: History, observe) => {
    const { calls, failures, doing, kept, heard } = await aCall();

    for (const step of steps) {
      await doing(step);
    }

    let other = 'none';

    calls.beforeSaving =
      meanwhile === null
        ? null
        : async () => {
            other = await doing(meanwhile);
          };

    const says = await doing(last);

    calls.beforeSaving = null;

    if (meanwhile === null && failures.length > 0) {
      throw new Error('Spotlight fails to clear up');
    }
    observe('outcome', { says, other, kept: kept(), heard: await heard() });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'one host sends it, and the caller hears of it',
      seen(observations, 'outcome'),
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
      name: 'nothing is said',
      law: 'one host sends it, and the caller hears of it',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
