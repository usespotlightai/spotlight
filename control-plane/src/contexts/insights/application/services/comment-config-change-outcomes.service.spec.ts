import {
  PULL_REQUEST,
  NAMES,
  labelledRun,
  commentingOn,
  openedOnThePullRequest,
  ranUpTo,
  concludedAt,
} from '@insights/commented-outcomes.fake-spec';
import { configChangeOutcomesOf } from '@insights/config-change-outcomes.fake-spec';
import { OUTCOME_WINDOW_RUNS } from '@insights/domain/services/change-outcome-verdicts';
import { SECOND_CONFIG } from '@insights/runs.fake-spec';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { itemAt } from '@shared-kernel/domain/item-at';
import { describe, expect, it } from 'vitest';

const MINUTE_MS = 60 * 1000;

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
});
