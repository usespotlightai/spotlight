// Which server leads, moment by moment, while renewals fail, Redis is slow, and servers stop or die.
//
//   A renews; 20 seconds pass; B renews; 10 seconds pass   // → A leads for 25 seconds, then nobody
//   the same; B renews                                      // → B leads
//   A renews; A stops; B renews                             // → B leads at once
//   A renews; Redis loses the lease; B renews               // → both, until A asks again
//   A renews; A dies; B renews                              // → nobody, until 30 seconds after A renewed
import { Instance } from '@platform/cluster/instance';
import { Leadership } from '@platform/redis/leadership';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import RedisMock from 'ioredis-mock';
import { vi } from 'vitest';

import { noting, saying, seen, sequences } from './histories';

const STEPS = [
  'A renews',
  'A renews, but Redis never gets it',
  'A renews, but its answer is lost',
  'A renews, and the answer takes 6 seconds',
  'A stops',
  'A stops, but Redis never hears so',
  'A dies',
  'B renews',
  'B stops',
  'B dies',
  'Redis loses the lease',
  '10 seconds pass',
  '20 seconds pass',
] as const;

type Step = (typeof STEPS)[number];

type History = readonly Step[];

type Name = 'A' | 'B';

const SECOND = 1_000;

const PASSES: Partial<Record<Step, number>> = {
  '10 seconds pass': 10 * SECOND,
  '20 seconds pass': 20 * SECOND,
};

const expectedOf = (history: History): readonly string[] => {
  const leadsUntil: Record<Name, number> = { A: 0, B: 0 };
  // Whose name is in Redis: a server that starts again has another name than before it died.
  let lease: { readonly of: Name | 'one that died'; readonly until: number } = {
    of: 'one that died',
    until: 0,
  };
  let now = 0;

  const asks = (name: Name): boolean => {
    if (now < lease.until && lease.of !== name) {
      return false;
    }
    lease = { of: name, until: now + 30 * SECOND };
    return true;
  };
  const renews = (name: Name, takes = 0): void => {
    const sent = now;
    const isGiven = asks(name);
    now += takes;
    leadsUntil[name] = isGiven ? sent + 25 * SECOND : 0;
  };
  const ends = (name: Name, givesBack: boolean): void => {
    leadsUntil[name] = 0;
    if (lease.of === name) {
      lease = givesBack
        ? { of: 'one that died', until: 0 }
        : { ...lease, of: 'one that died' };
    }
  };

  return history.map((step) => {
    now += PASSES[step] ?? 0;

    if (step === 'A renews' || step === 'B renews') {
      renews(step === 'A renews' ? 'A' : 'B');
    } else if (step === 'A renews, and the answer takes 6 seconds') {
      renews('A', 6 * SECOND);
    } else if (step === 'A renews, but its answer is lost') {
      asks('A');
    } else if (step === 'A stops' || step === 'B stops') {
      ends(step === 'A stops' ? 'A' : 'B', true);
    } else if (
      step === 'A dies' ||
      step === 'B dies' ||
      step === 'A stops, but Redis never hears so'
    ) {
      ends(step === 'B dies' ? 'B' : 'A', false);
    } else if (step === 'Redis loses the lease') {
      lease = { of: 'one that died', until: 0 };
    }

    if (now < leadsUntil.A) {
      return now < leadsUntil.B ? 'A and B' : 'A';
    }

    return now < leadsUntil.B ? 'B' : 'nobody';
  });
};

// Every start, and more steps after A leads, for a while or not.
const HISTORIES: readonly History[] = [
  ...sequences(STEPS, 3).filter((history) => history.length > 0),
  ...sequences(STEPS, 3)
    .filter((history) => history.length === 3)
    .flatMap((history): History[] => [
      ['A renews', ...history],
      ['A renews', '20 seconds pass', ...history],
    ]),
];

const START = Date.UTC(2026, 11, 24);

const redis = new RedisMock();

const logger = partial<LoggerPort>({ warn: () => {} });

const walked = async (history: History): Promise<readonly string[]> => {
  await redis.flushall();
  let now = 0;
  let link: 'works' | 'is cut' | 'loses the answer' | 'is slow' = 'works';

  const passes = (ms: number): void => {
    now += ms;
    vi.setSystemTime(START + now);
  };
  const starts = (): Leadership =>
    new Leadership(
      {
        eval: async (script, keys, ...args) => {
          if (link === 'is cut') {
            throw new Error('Redis is not reachable');
          }
          const answer: unknown = await redis.eval(script, keys, ...args);

          if (link === 'loses the answer') {
            throw new Error('Command timed out');
          }
          if (link === 'is slow') {
            passes(6 * SECOND);
          }

          return answer;
        },
      },
      new Instance('http://10.0.0.2:3000'),
      logger,
      () => now,
    );
  const servers: Record<Name, Leadership> = { A: starts(), B: starts() };
  // They still run for a moment, with their work, after they gave the lease back.
  const stopped: Leadership[] = [];
  const leaders: string[] = [];

  passes(0);

  for (const step of history) {
    const name: Name = step.startsWith('B') ? 'B' : 'A';
    link = 'works';
    passes(PASSES[step] ?? 0);

    switch (step) {
      case 'A renews, but Redis never gets it':
        link = 'is cut';
        await servers.A.renew();
        break;
      case 'A renews, but its answer is lost':
        link = 'loses the answer';
        await servers.A.renew();
        break;
      case 'A renews, and the answer takes 6 seconds':
        link = 'is slow';
        await servers.A.renew();
        break;
      case 'A renews':
      case 'B renews':
        await servers[name].renew();
        break;
      case 'A stops, but Redis never hears so':
        link = 'is cut';
        await servers.A.beforeApplicationShutdown();
        stopped.push(servers.A);
        servers.A = starts();
        break;
      case 'A stops':
      case 'B stops':
        await servers[name].beforeApplicationShutdown();
        stopped.push(servers[name]);
        servers[name] = starts();
        break;
      case 'A dies':
      case 'B dies':
        servers[name] = starts();
        break;
      case 'Redis loses the lease':
        await redis.flushall();
        break;
      case '10 seconds pass':
      case '20 seconds pass':
        break;
    }

    const leading = [
      ...(['A', 'B'] as const).filter((each) => servers[each].held()),
      ...(stopped.some((each) => each.held()) ? ['one that stopped'] : []),
    ];
    leaders.push(leading.length > 0 ? leading.join(' and ') : 'nobody');
  }

  return leaders;
};

oracleProperty({
  id: 'leadership',
  law: {
    statement:
      'At most one server leads while Redis keeps the lease. A server leads for 25 seconds from the moment it sent the last renewal that Redis granted, and stops at once when Redis says that another has the lease. A renewal that never arrives, or whose answer is lost, gives no more time and takes none away; a slow answer counts from when it was asked for. A server that stops leads no more from then on, also when Redis never hears of it. When a leader stops, the next server that asks leads at once. When it dies, or cannot reach Redis to renew or to give the lease back, nobody else leads until 30 seconds after Redis last granted it. Only when Redis itself loses the lease can two servers lead, until the first of them is refused or its 25 seconds end.',
    authority:
      "leadership.spec.ts: 'leads once the store grants the lease, and not before', 'does not lead while another instance holds the lease', 'stops leading before the lease can expire when renewals stall', 'keeps leading through a failed renewal until its deadline', 'gives the lease back when it stops' and 'lets one instance lead on a shared store, and the next one after it stops'.",
    limits:
      'Two servers and at most three steps, or three after A renewed and 0 or 20 seconds passed; no two at the same instant, so renewals that overlap and a stop during a renewal are not here. A server without Redis always leads, and is not here either. The clocks of the servers and of Redis run equally fast: a server that is suspended whole, with its clock, can believe that it leads for up to 25 seconds after it wakes. Servers renew every 10 seconds in reality, which bounds how long two lead after Redis lost the lease; here they renew only when a step says so. What a leader started before it lost the lease is not stopped, and that is not here. A server that stopped is asked whether it leads until the history ends; one that died is gone. The timer that renews, and that it ends as the server stops, is not here. Taken for granted of Redis: a script runs whole, and a key ends at its time. The scripts run on the Redis of ioredis-mock; leadership.e2e-spec.ts runs them on a real one.',
  },
  owns: [
    'src/platform/redis/leadership.ts#Leadership.held',
    'src/platform/redis/leadership.ts#Leadership.renew',
    'src/platform/redis/leadership.ts#Leadership.renewed',
    'src/platform/redis/leadership.ts#Leadership.beforeApplicationShutdown',
  ],
  histories: HISTORIES,
  label: (history) => history.join('; '),
  model: expectedOf,
  driver: noting(async (history, observe) => {
    vi.useFakeTimers({ toFake: ['Date'], now: START });

    try {
      observe('leaders', await walked(history));
    } finally {
      vi.useRealTimers();
    }
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'leaders',
      'who leads after each step',
      seen(observations, 'leaders'),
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
      name: 'two servers lead',
      law: 'who leads after each step',
      history: { enumerated: 0 },
      corrupt: saying('leaders', ['A and B']),
    },
  ],
});
