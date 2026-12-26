// When an instance sweeps old live changes, and how it stops.
//
//   tick, tick    // → one sweep: the second finds it running
//   tick, stop, the delete ends    // → it has stopped only now
import { Instance } from '@platform/cluster/instance';
import type { LiveNoticeLogPort } from '@platform/live/live-notice-log.port';
import { LiveNoticeRetentionWorker } from '@platform/live/live-notice-retention.worker';
import { Leadership } from '@platform/redis/leadership';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import { QUIET, settled } from './live-stream-in-memory';

const STEPS = [
  'tick',
  'it deletes a full batch',
  'it deletes the last batch',
  'its delete fails',
  'leadership moves',
  'stop',
] as const;

type Step = (typeof STEPS)[number];

// After each step: the deletes begun so far, whether one is under way, and whether the worker has stopped.
interface Standing {
  readonly begun: number;
  readonly deleting: boolean;
  readonly stopped: boolean;
}

const standingsOf = (steps: readonly Step[]): Standing[] => {
  let begun = 0;
  let sweeping = false;
  let leads = true;
  let stops = false;

  return steps.map((step) => {
    switch (step) {
      case 'tick':
        if (leads && !stops && !sweeping) {
          sweeping = true;
          begun += 1;
        }
        break;
      case 'it deletes a full batch':
        begun += sweeping ? 1 : 0;
        break;
      case 'it deletes the last batch':
      case 'its delete fails':
        sweeping = false;
        break;
      case 'leadership moves':
        leads = !leads;
        break;
      case 'stop':
        stops = true;
        break;
    }

    return { begun, deleting: sweeping, stopped: stops && !sweeping };
  });
};

class MovingLeadership extends Leadership {
  leads = true;

  constructor() {
    super(null, new Instance('http://10.0.0.2:3000'), QUIET);
  }

  override held(): boolean {
    return this.leads;
  }
}

interface Delete {
  readonly limit: number;
  readonly resolve: (count: number) => void;
  readonly reject: (error: Error) => void;
}

class SlowLog implements LiveNoticeLogPort {
  begun = 0;
  mostAtOnce = 0;
  readonly underWay: Delete[] = [];

  hold(): never {
    throw new Error('A sweep holds nothing');
  }

  append(): never {
    throw new Error('A sweep adds nothing');
  }

  appendLeft(): never {
    throw new Error('A sweep adds nothing');
  }

  changes(): never {
    throw new Error('A sweep reads nothing');
  }

  lastNumbered(): never {
    throw new Error('A sweep reads nothing');
  }

  logs(): never {
    throw new Error('A sweep reads nothing');
  }

  prune(_before: Date, limit: number): Promise<number> {
    this.begun += 1;

    return new Promise((resolve, reject) => {
      this.underWay.push({ limit, resolve, reject });
      this.mostAtOnce = Math.max(this.mostAtOnce, this.underWay.length);
    });
  }
}

oracleProperty({
  id: 'live-retention-ticks',
  law: {
    statement:
      'Every tick starts a sweep while the instance leads, none of its sweeps runs and it was not told to stop, also after one that failed. So there is one sweep at a time, with one delete under way. A sweep that has begun goes on to its end. Told to stop, the instance has stopped once its sweep ended, and deletes nothing after that.',
    authority:
      "The code's own: LiveNoticeRetentionWorker.tick and onModuleDestroy in live-notice-retention.worker.ts.",
    limits:
      'One instance. A sweep goes on when leadership moves, which is what the code does and no rule. What a sweep deletes is in live-retention-sweeps.',
  },
  owns: [
    'src/platform/live/live-notice-retention.worker.ts#LiveNoticeRetentionWorker.tick',
    'src/platform/live/live-notice-retention.worker.ts#LiveNoticeRetentionWorker.onModuleDestroy',
  ],
  histories: sequences(STEPS, 5),
  label: (steps) => steps.join(', ') || 'nothing',
  model: standingsOf,
  driver: noting(async (steps, observe) => {
    const log = new SlowLog();
    const leadership = new MovingLeadership();
    const worker = new LiveNoticeRetentionWorker(
      log,
      leadership,
      { now: () => new Date(0), sleep: async () => undefined },
      QUIET,
    );
    const standings: Standing[] = [];
    let stopped = false;

    for (const step of steps) {
      switch (step) {
        case 'tick':
          void worker.tick();
          break;
        case 'it deletes a full batch': {
          const running = log.underWay.shift();
          running?.resolve(running.limit);
          break;
        }
        case 'it deletes the last batch':
          log.underWay.shift()?.resolve(1);
          break;
        case 'its delete fails':
          log.underWay.shift()?.reject(new Error('the database is gone'));
          break;
        case 'leadership moves':
          leadership.leads = !leadership.leads;
          break;
        case 'stop':
          void worker.onModuleDestroy().then(() => {
            stopped = true;
          });
          break;
      }

      await settled();
      standings.push({
        begun: log.begun,
        deleting: log.underWay.length > 0,
        stopped,
      });
    }

    observe('at once', log.mostAtOnce <= 1);
    observe('standings', standings);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'at once',
      'one delete at a time',
      seen(observations, 'at once'),
      true,
    ) ??
    differs(
      'standings',
      'it sweeps when it should, and stops when it is done',
      seen(observations, 'standings'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'two deletes at once',
      law: 'one delete at a time',
      history: { enumerated: 0 },
      corrupt: saying('at once', false),
    },
    {
      name: 'a delete that nobody began',
      law: 'it sweeps when it should, and stops when it is done',
      history: { enumerated: 0 },
      corrupt: saying('standings', [
        { begun: 1, deleting: true, stopped: false },
      ]),
    },
  ],
});
