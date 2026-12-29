import {
  commentingOn,
  concludedAt,
  labelledRun,
  NAMES,
  openedOnThePullRequest,
  ranUpTo,
} from '@insights/commented-outcomes.fake-spec';
import {
  ConfigChangeOutcomeLocksInMemory,
  configChangeOutcomesOf,
} from '@insights/config-change-outcomes.fake-spec';
// The comment Insights posts on a config pull request holds every verdict, however its jobs overlap.
//
//   Build concludes, posting…, Review concludes, posted   // → posted again, with both
import type { ConfigChangeOutcomeRepository } from '@insights/domain/repositories/config-change-outcome.repository';
import { OUTCOME_WINDOW_RUNS } from '@insights/domain/services/change-outcome-verdicts';
import { SECOND_CONFIG } from '@insights/runs.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import {
  differs,
  type GeneratedHistories,
  oracleProperty,
  pass,
  type Verdict,
} from '@tanstack/oracles';
import fc from 'fast-check';

import { noting, saying, seen } from './histories';

const DURING = 'an outcome concludes while a comment is being posted';

// Work that waits for its turn. Everything else settles before the next one goes on, so the picks alone say the order.
class Turns {
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly picks: readonly number[]) {}

  readonly mine = (): Promise<void> =>
    new Promise((resolve) => {
      this.waiting.push(resolve);
    });

  async until(work: Promise<unknown>): Promise<void> {
    const state = { done: false };
    const finished = work.finally(() => {
      state.done = true;
    });

    for (let turn = 0; !state.done; turn++) {
      await new Promise((resolve) => {
        setImmediate(resolve);
      });

      const pick = (this.picks[turn] ?? 0) % Math.max(this.waiting.length, 1);
      this.waiting.splice(pick, 1).forEach((go) => {
        go();
      });
    }

    await finished;
  }
}

// Which of those waiting goes on next, turn by turn.
const histories: GeneratedHistories<readonly number[]> = {
  arbitrary: fc.array(fc.nat({ max: 5 }), { maxLength: 16 }),
  states: [DURING],
  runs: 100,
  fixedSeeds: [20261222],
  constructed: [
    {
      name: 'the second concludes while the first is being posted',
      enters: [DURING],
      // Build concludes, the job reads and starts to post, then Review concludes.
      build: () => [0, 1, 3],
    },
  ],
};

oracleProperty({
  id: 'config-change-comments',
  law: {
    statement:
      'The last comment on a config pull request holds the verdict of every outcome that concluded, even one that concluded while the job was posting, and no comment is posted while the pull request is locked.',
    authority:
      "comment-config-change-outcomes.service.spec.ts, whose generated test this replaces: 'keeps every verdict in the last comment when two outcomes of one pull request conclude while the job posts, and posts with no lock held'.",
    limits:
      'Two stations, one process, and posts that succeed. Its plain tests say what follows a failed one.',
  },
  owns: [
    'src/contexts/insights/application/services/comment-config-change-outcomes.service.ts#CommentConfigChangeOutcomes.concluded',
    'src/contexts/insights/application/services/comment-config-change-outcomes.service.ts#CommentConfigChangeOutcomes.processDue',
    'src/contexts/insights/application/services/comment-config-change-outcomes.service.ts#CommentConfigChangeOutcomes.posted',
    'src/contexts/insights/application/services/comment-config-change-outcomes.service.ts#CommentConfigChangeOutcomes.commented',
  ],
  histories,
  resolve: (picks: readonly number[]) => picks,
  model: () => ({ sections: [...NAMES.values()], lockedPosts: 0 }),
  driver: noting(async (picks, observe) => {
    const turns = new Turns(picks);
    const locks = new ConfigChangeOutcomeLocksInMemory();
    const station = configChangeOutcomesOf({
      now: new Date('2026-11-20T09:00:00.000Z'),
      locks,
    });
    openedOnThePullRequest(station);

    for (const stationId of NAMES.keys()) {
      await ranUpTo(station, stationId, OUTCOME_WINDOW_RUNS);
    }

    let posting = 0;
    let lockedPosts = 0;
    const { comments, posted } = commentingOn(station, {
      locks,
      outcomes: partial<ConfigChangeOutcomeRepository>({
        find: (outcomeId) => station.outcomes.find(outcomeId),
        linkedTo: async (workspaceId, pullRequest) => {
          await turns.mine();
          return station.outcomes.linkedTo(workspaceId, pullRequest);
        },
      }),
      post: async (comment, into) => {
        lockedPosts += locks.holdsPullRequest(comment) ? 1 : 0;
        posting += 1;
        await turns.mine();
        posting -= 1;
        into.push(comment);
      },
    });

    const concluding = [...NAMES.keys()].map(async (stationId) => {
      await turns.mine();

      if (posting > 0) {
        observe('reach', DURING);
      }

      const last = labelledRun(
        stationId,
        OUTCOME_WINDOW_RUNS + 1,
        SECOND_CONFIG,
      );
      await station.records.add(last);
      await station.ended(last);

      for (const event of concludedAt(station, stationId)) {
        await comments.concluded(event);
      }
    });
    const jobs = [1, 2, 3].map(async () => {
      await turns.mine();
      await comments.processDue();
    });

    await turns.until(Promise.all([...concluding, ...jobs]));

    for (let job = 0; job < 3; job++) {
      await turns.until(comments.processDue());
    }

    const body = posted[posted.length - 1]?.body ?? '';

    observe('comment', {
      sections: [...NAMES.values()].filter((name) =>
        body.includes(`#### ${name}`),
      ),
      lockedPosts,
    });
  }),
  check: (_picks, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'comment',
      'every verdict',
      seen(observations, 'comment'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: {
        constructed: 'the second concludes while the first is being posted',
      },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'a verdict is lost',
      law: 'every verdict',
      history: {
        constructed: 'the second concludes while the first is being posted',
      },
      corrupt: saying('comment', { sections: ['Build'], lockedPosts: 0 }),
    },
  ],
});
