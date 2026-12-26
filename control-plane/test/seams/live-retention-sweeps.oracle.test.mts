// Which live changes one sweep of the log deletes.
//
//   1,500 from 25 hours ago, 20 from an hour ago    // → deletes the 1,500, in two batches
//   60,000 from 25 hours ago    // → deletes 50,000, and leaves the rest to the next sweep
import { Instance } from '@platform/cluster/instance';
import type { LiveNoticeLogPort } from '@platform/live/live-notice-log.port';
import { LiveNoticeRetentionWorker } from '@platform/live/live-notice-retention.worker';
import { Leadership } from '@platform/redis/leadership';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { QUIET } from './live-stream-in-memory';

const NOW = Date.UTC(2026, 11, 1, 9);
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const BATCH = 1_000;
const MOST = 50 * BATCH;

interface History {
  // How many are from days ago, and from just over a day ago.
  readonly days: number;
  readonly old: number;
  // How many are exactly a day old, and just under a day.
  readonly young: number;
  // How long each delete takes, in which others grow old.
  readonly takes: number;
  // The delete at which the database fails, if it gets that far.
  readonly failsAt: number | null;
}

const AMOUNTS = [0, 1, 999, 1_000, 1_001, 2_500, 49_999, 50_000, 60_000];

const oracleOf = ({ days, old, failsAt }: History) => {
  const older = days + old;
  const due = Math.min(older, MOST);
  // A batch that is not full is the last, so a full one is followed by another, up to 50.
  const batches = Math.min(Math.floor(older / BATCH) + 1, MOST / BATCH);

  return failsAt !== null && failsAt < batches
    ? {
        deleted: 'the database is gone',
        batches: failsAt + 1,
        left: older - failsAt * BATCH,
      }
    : { deleted: due, batches, left: older - due };
};

class AgedLog implements LiveNoticeLogPort {
  now = NOW;
  batches = 0;
  deletedAtOnce = 0;
  readonly #rows: { readonly at: number; count: number }[];

  constructor(private readonly history: History) {
    this.#rows = [
      { at: NOW - DAY, count: history.young },
      { at: NOW - DAY + 1, count: history.young },
      { at: NOW - DAY - 1, count: history.old },
      { at: NOW - 3 * DAY, count: history.days },
    ];
  }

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

  async prune(before: Date, limit: number): Promise<number> {
    const { failsAt, takes } = this.history;
    const batch = this.batches;

    this.batches += 1;
    this.now += takes;

    if (batch === failsAt) {
      throw new Error('the database is gone');
    }

    let left = limit;

    for (const row of this.#rows) {
      if (row.at < before.getTime()) {
        const taken = Math.min(left, row.count);

        row.count -= taken;
        left -= taken;
      }
    }

    this.deletedAtOnce = Math.max(this.deletedAtOnce, limit - left);

    return limit - left;
  }

  count(isOld: boolean): number {
    return this.#rows
      .filter(({ at }) => at < NOW - DAY === isOld)
      .reduce((sum, { count }) => sum + count, 0);
  }
}

oracleProperty({
  id: 'live-retention-sweeps',
  law: {
    statement:
      'A sweep deletes the live changes that were more than a day old when it began, and none newer, however long it takes. It deletes at most 1,000 at a time and 50 times, says how many, and leaves the rest to the next sweep. When the database fails, what it deleted stays deleted, and the sweep fails.',
    authority:
      "The code's own: LIVE_NOTICE_RETENTION_MS, BATCH and BATCHES in live-notice-retention.worker.ts.",
    limits: 'Which of the old ones go first is up to the log.',
  },
  owns: [
    'src/platform/live/live-notice-retention.worker.ts#LiveNoticeRetentionWorker.sweep',
  ],
  histories: AMOUNTS.flatMap((days) =>
    AMOUNTS.flatMap((old) =>
      [0, 2_000].flatMap((young) =>
        [0, HOUR].flatMap((takes) =>
          [null, 0, 1, 49].map((failsAt): History => ({
            days,
            old,
            young,
            takes,
            failsAt,
          })),
        ),
      ),
    ),
  ),
  label: ({ days, old, young, takes, failsAt }) =>
    `${days} of days ago, ${old} of over a day, ${young} younger${takes > 0 ? ', slowly' : ''}${failsAt === null ? '' : `, failing at ${failsAt}`}`,
  model: (history) => ({ ...oracleOf(history), young: 2 * history.young }),
  driver: noting(async (history, observe) => {
    const log = new AgedLog(history);
    const worker = new LiveNoticeRetentionWorker(
      log,
      new Leadership(null, new Instance('http://10.0.0.2:3000'), QUIET),
      { now: () => new Date(log.now), sleep: async () => undefined },
      QUIET,
    );
    let deleted: unknown;

    try {
      deleted = await worker.sweep();
    } catch (error) {
      deleted = error instanceof Error ? error.message : error;
    }

    observe('young', log.count(false));
    observe('at most', log.deletedAtOnce <= BATCH);
    observe('swept', {
      deleted,
      batches: log.batches,
      left: log.count(true),
    });
  }),
  check: (_history, observations, { young, ...swept }): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'young',
      'nothing of the last day goes',
      seen(observations, 'young'),
      young,
    ) ??
    differs(
      'at most',
      'at most 1,000 at a time',
      seen(observations, 'at most'),
      true,
    ) ??
    differs(
      'swept',
      'all that is older, up to 50 batches',
      seen(observations, 'swept'),
      swept,
    ) ??
    pass,
  calibrations: [
    {
      name: 'a young one goes',
      law: 'nothing of the last day goes',
      history: { enumerated: 0 },
      corrupt: saying('young', -1),
    },
    {
      name: 'more than a batch at once',
      law: 'at most 1,000 at a time',
      history: { enumerated: 0 },
      corrupt: saying('at most', false),
    },
    {
      name: 'it does not sweep',
      law: 'all that is older, up to 50 batches',
      history: { enumerated: 0 },
      corrupt: saying('swept', { deleted: 0, batches: 0, left: 0 }),
    },
  ],
});
