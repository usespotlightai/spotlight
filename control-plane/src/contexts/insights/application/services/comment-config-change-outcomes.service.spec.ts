import type { ConfigChangeComment } from '@insights/application/ports/config-change-comments.port';
import type { ConfigChangeOutcomeLocksPort } from '@insights/application/ports/config-change-outcome-locks.port';
import { CommentConfigChangeOutcomes } from '@insights/application/services/comment-config-change-outcomes.service';
import {
  ConfigChangeOutcomeCommentsInMemory,
  ConfigChangeOutcomeLocksInMemory,
  configChangeOutcomesOf,
  type OutcomesAtStation,
} from '@insights/config-change-outcomes.fake-spec';
import { ConfigChangeOutcomeConcluded } from '@insights/domain/events/config-change-outcome-concluded.event';
import type { ConfigChangeOutcomeRepository } from '@insights/domain/repositories/config-change-outcome.repository';
import { OUTCOME_WINDOW_RUNS } from '@insights/domain/services/change-outcome-verdicts';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import {
  endedRecord,
  FIRST_CONFIG,
  SECOND_CONFIG,
  TEAM,
  WORKSPACE,
} from '@insights/runs.fake-spec';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const START = new Date('2026-11-01T09:00:00.000Z').getTime();
const MINUTE_MS = 60 * 1000;
const PULL_REQUEST = PullRequestUrl.of('https://github.com/acme/config/pull/7');
const NAMES = new Map([
  ['station_build', 'Build'],
  ['station_review', 'Review'],
]);

const labelledRun = (
  stationId: string,
  number: number,
  fingerprint: string,
) => {
  const startedAt = new Date(START + number * MINUTE_MS);
  const endedAt = new Date(startedAt.getTime() + 30_000);

  return endedRecord(`${stationId}_run_${number}`, {
    taskId: `${stationId}_task_${number}`,
    stationId,
    fingerprint,
    startedAt,
    endedAt,
  }).recordAction(
    PersonAction.of(
      'sent-back',
      new Date(endedAt.getTime() + MINUTE_MS),
      UserId.of('user_reviewer'),
    ),
  );
};

const NOT_REPORTED = { report: () => undefined };
const QUIET = partial<LoggerPort>({ error: () => undefined });

interface Commenting {
  readonly comments: CommentConfigChangeOutcomes;
  readonly requests: ConfigChangeOutcomeCommentsInMemory;
  readonly posted: ConfigChangeComment[];
}

const commentingOn = (
  station: OutcomesAtStation,
  {
    locks = station.locks,
    outcomes = station.outcomes,
    post = async (comment, posted) => void posted.push(comment),
  }: {
    readonly locks?: ConfigChangeOutcomeLocksPort;
    readonly outcomes?: ConfigChangeOutcomeRepository;
    readonly post?: (
      comment: ConfigChangeComment,
      posted: ConfigChangeComment[],
    ) => Promise<void>;
  } = {},
): Commenting => {
  const posted: ConfigChangeComment[] = [];
  const requests = new ConfigChangeOutcomeCommentsInMemory();
  const comments = new CommentConfigChangeOutcomes(
    {
      outcomes,
      requests,
      stations: {
        nameOf: async (stationId) => NAMES.get(stationId.value) ?? null,
      },
    },
    { post: (comment) => post(comment, posted) },
    locks,
    station.clock,
    NOT_REPORTED,
    QUIET,
  );

  return { comments, requests, posted };
};

const openedOnThePullRequest = (station: OutcomesAtStation): void => {
  for (const stationId of NAMES.keys()) {
    station.pullRequests.opened({
      configPullRequestId: `config_pr_${stationId}`,
      workspaceId: WORKSPACE,
      teamId: TEAM,
      stationId: StationId.of(stationId),
      fingerprint: SECOND_CONFIG,
      url: PULL_REQUEST,
      openedAt: new Date(START),
    });
  }
};

const ranUpTo = async (
  station: OutcomesAtStation,
  stationId: string,
  last: number,
): Promise<void> => {
  for (let number = 1; number <= last; number++) {
    const record = labelledRun(
      stationId,
      number,
      number === 1 ? FIRST_CONFIG : SECOND_CONFIG,
    );

    await station.records.add(record);
    await station.ended(record);
  }
};

const concludedAt = (station: OutcomesAtStation, stationId: string) =>
  station.outcomes.events.filter(
    (each): each is ConfigChangeOutcomeConcluded =>
      each instanceof ConfigChangeOutcomeConcluded &&
      each.stationId.value === stationId,
  );

describe('comments on config change outcomes', () => {
  it('posts every concluded outcome of one pull request in one comment, one section per station, from a job', async () => {
    const station = configChangeOutcomesOf({
      now: new Date('2026-11-20T09:00:00.000Z'),
    });
    openedOnThePullRequest(station);

    for (const stationId of NAMES.keys()) {
      await ranUpTo(station, stationId, OUTCOME_WINDOW_RUNS + 1);
    }

    const { comments, requests, posted } = commentingOn(station);

    for (const stationId of NAMES.keys()) {
      for (const event of concludedAt(station, stationId)) {
        await comments.concluded(event);
      }
    }

    expect(posted).toEqual([]);
    expect([...requests.stored.values()].map((each) => each.requests)).toEqual([
      2,
    ]);

    await comments.processDue();

    const last = itemAt(posted, posted.length - 1);

    expect(posted).toHaveLength(1);
    expect(last?.pullRequest).toEqual(PULL_REQUEST);
    expect(last?.body.match(/### Outcome of this config change/g)).toHaveLength(
      1,
    );
    expect(last?.body).toContain('#### Build');
    expect(last?.body).toContain('#### Review');
    expect(requests.stored.size).toBe(0);
  });

  it('posts again when an outcome concludes while its pull request comment is being posted', async () => {
    const station = configChangeOutcomesOf({
      now: new Date('2026-11-20T09:00:00.000Z'),
    });
    openedOnThePullRequest(station);
    await ranUpTo(station, 'station_build', OUTCOME_WINDOW_RUNS + 1);
    await ranUpTo(station, 'station_review', OUTCOME_WINDOW_RUNS);

    let concludeDuringPost: (() => Promise<void>) | null = null;
    const { comments, requests, posted } = commentingOn(station, {
      post: async (comment, into) => {
        const concluding = concludeDuringPost;
        concludeDuringPost = null;
        await concluding?.();
        into.push(comment);
      },
    });

    for (const event of concludedAt(station, 'station_build')) {
      await comments.concluded(event);
    }

    concludeDuringPost = async () => {
      const closing = labelledRun(
        'station_review',
        OUTCOME_WINDOW_RUNS + 1,
        SECOND_CONFIG,
      );
      await station.records.add(closing);
      await station.ended(closing);

      for (const event of concludedAt(station, 'station_review')) {
        await comments.concluded(event);
      }
    };

    await comments.processDue();

    expect(posted).toHaveLength(1);
    expect(itemAt(posted, 0)?.body).not.toContain('#### Review');
    expect(requests.stored.size).toBe(1);

    await comments.processDue();

    expect(posted).toHaveLength(2);
    expect(itemAt(posted, 1)?.body).toContain('#### Build');
    expect(itemAt(posted, 1)?.body).toContain('#### Review');
    expect(requests.stored.size).toBe(0);
  });

  it('tries a failed post again after its backoff, and keeps the request until it is posted', async () => {
    const now = new Date('2026-11-20T09:00:00.000Z');
    const station = configChangeOutcomesOf({ now });
    openedOnThePullRequest(station);
    await ranUpTo(station, 'station_build', OUTCOME_WINDOW_RUNS + 1);

    let failures = 1;
    const { comments, requests, posted } = commentingOn(station, {
      post: async (comment, into) => {
        if (failures-- > 0) {
          throw new Error('GitHub answered 502');
        }
        into.push(comment);
      },
    });

    for (const event of concludedAt(station, 'station_build')) {
      await comments.concluded(event);
    }

    await comments.processDue();
    await comments.processDue();

    expect(posted).toEqual([]);
    expect(requests.stored.size).toBe(1);

    station.movedTo(new Date(now.getTime() + 60_000));
    await comments.processDue();

    expect(posted).toHaveLength(1);
    expect(requests.stored.size).toBe(0);
  });

  it('holds a post the GitHub allowance keeps for live work until it resets, spending no attempt', async () => {
    const now = new Date('2026-11-20T09:00:00.000Z');
    const resetsAt = new Date(now.getTime() + 40 * MINUTE_MS);
    const station = configChangeOutcomesOf({ now });
    openedOnThePullRequest(station);
    await ranUpTo(station, 'station_build', OUTCOME_WINDOW_RUNS + 1);

    let held = 6;
    const { comments, requests, posted } = commentingOn(station, {
      post: async (comment, into) => {
        if (held-- > 0) {
          throw new UpstreamLimitError('commenting', resetsAt);
        }
        into.push(comment);
      },
    });

    for (const event of concludedAt(station, 'station_build')) {
      await comments.concluded(event);
    }

    for (let pass = 0; pass < 6; pass++) {
      await comments.processDue();
      expect(posted).toEqual([]);
      expect(requests.stored.size).toBe(1);
      station.movedTo(resetsAt);
    }

    await comments.processDue();

    expect(posted).toHaveLength(1);
    expect(requests.stored.size).toBe(0);
  });

  it('keeps every verdict in the last comment when two outcomes of one pull request conclude while the job posts, and posts with no lock held', async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), async (s) => {
        const { posted, lockedPosts } = await concludedTogether(s);
        const last = itemAt(posted, posted.length - 1);

        expect(last?.body).toContain('#### Build');
        expect(last?.body).toContain('#### Review');
        expect(lockedPosts).toBe(0);
      }),
      { numRuns: 200 },
    );
  });
});

const concludedTogether = async (
  s: fc.Scheduler,
): Promise<{
  readonly posted: readonly ConfigChangeComment[];
  readonly lockedPosts: number;
}> => {
  const locks = new ConfigChangeOutcomeLocksInMemory();
  const station = configChangeOutcomesOf({
    now: new Date('2026-11-20T09:00:00.000Z'),
    locks,
  });
  openedOnThePullRequest(station);

  for (const stationId of NAMES.keys()) {
    await ranUpTo(station, stationId, OUTCOME_WINDOW_RUNS);
  }

  const later = () => s.schedule(Promise.resolve());
  let lockedPosts = 0;
  const { comments, posted } = commentingOn(station, {
    locks,
    outcomes: partial<ConfigChangeOutcomeRepository>({
      find: (outcomeId) => station.outcomes.find(outcomeId),
      linkedTo: async (workspaceId, pullRequest) => {
        await later();
        return station.outcomes.linkedTo(workspaceId, pullRequest);
      },
    }),
    post: async (comment, into) => {
      if (locks.holdsPullRequest(comment)) {
        lockedPosts++;
      }
      await later();
      into.push(comment);
    },
  });
  const concluding = [...NAMES.keys()].map(async (stationId) => {
    await later();
    const record = labelledRun(
      stationId,
      OUTCOME_WINDOW_RUNS + 1,
      SECOND_CONFIG,
    );
    await station.records.add(record);
    await station.ended(record);

    for (const event of concludedAt(station, stationId)) {
      await comments.concluded(event);
    }
  });
  const ticking = [1, 2, 3].map(async () => {
    await later();
    await comments.processDue();
  });

  await s.waitFor(Promise.all([...concluding, ...ticking]));

  for (let tick = 0; tick < 3; tick++) {
    await s.waitFor(comments.processDue());
  }

  return { posted, lockedPosts };
};
