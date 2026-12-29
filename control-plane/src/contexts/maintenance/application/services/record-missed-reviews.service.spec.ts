import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type {
  MissedReviewsPort,
  ReviewOnRecord,
  SaidReview,
} from '@maintenance/application/ports/missed-reviews.port';
import type { PeoplePort } from '@maintenance/application/ports/people.port';
import type {
  ProducingRun,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import {
  BACKFILL_OVERLAP_MS,
  LEFT_TO_THE_WEBHOOK_MS,
  RecordMissedReviews,
} from '@maintenance/application/services/record-missed-reviews.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('20439c79-cbd4-489c-830a-ead732695e61');
const LINE = LineId.of('r11-c');
const IMPLEMENTATION = StationId.of('98d03a2a-e1c7-4e21-a400-72a79e004aa1');
const CODE_REVIEW = StationId.of('code-review');
const REPOSITORY = 'usespotlightai/qa-tidepool';
const ASKED = 'Add a CHANGELOG.md line under Unreleased for this change.';
// Spotlight's clock on the dev stack runs 29 days ahead of GitHub's.
const APP_AHEAD_MS = 29 * 24 * 60 * 60_000;

// r11-c's accepted tasks whose first Implementation run left out CHANGELOG.md, reviewed on 12-10 before R11-P3-3.
const PULLS = [
  605, 607, 614, 617, 620, 623, 628, 630, 631, 637, 652, 657, 658,
] as const;

const pullOf = (number: number): string =>
  `https://github.com/${REPOSITORY}/pull/${number}`;
const taskOf = (number: number): TaskId => TaskId.of(`task_${number}`);
const firstRunOf = (number: number): RunId => RunId.of(`impl_${number}`);
const shaOf = (number: number, nth: number): string =>
  `${nth}${number}`.padEnd(40, 'a');
const firstHeadOf = (number: number): string => shaOf(number, 1);

// GitHub's time of each review: 12-10, before R11-P3-3 merged.
const reviewedAt = (at: number): Date =>
  new Date(Date.parse('2026-12-10T09:58:07Z') + at * 20 * 60_000);

// The first Implementation run, its review, and the run that added the line, on Spotlight's clock: all after the review by GitHub's.
const runsOf = (number: number, at: Date): readonly ProducingRun[] => {
  const app = (minutes: number): Date =>
    new Date(at.getTime() + APP_AHEAD_MS + minutes * 60_000);
  const head = (started: string, ended: string) => [
    { folder: 'qa-tidepool', started, ended },
  ];

  return [
    {
      runId: firstRunOf(number),
      lineId: LINE,
      stationId: IMPLEMENTATION,
      orderedAt: app(-30),
      heads: head(shaOf(number, 0), firstHeadOf(number)),
      changed: ['qa-tidepool/src/feature.ts'],
      pullRequestWrites: [],
    },
    {
      runId: RunId.of(`review_${number}`),
      lineId: LINE,
      stationId: CODE_REVIEW,
      orderedAt: app(-20),
      heads: head(firstHeadOf(number), firstHeadOf(number)),
      changed: [],
      pullRequestWrites: [],
    },
    {
      runId: RunId.of(`impl_again_${number}`),
      lineId: LINE,
      stationId: IMPLEMENTATION,
      orderedAt: app(10),
      heads: head(firstHeadOf(number), shaOf(number, 2)),
      changed: ['qa-tidepool/CHANGELOG.md'],
      pullRequestWrites: [],
    },
  ];
};

const ON_RECORD: readonly ReviewOnRecord[] = PULLS.map((number, at) => ({
  workspaceId: WORKSPACE,
  pullRequest: pullOf(number),
  reviewId: 6_277_538_000 + number,
  at: reviewedAt(at),
}));

// The wall clock, as GitHub stamps reviews.
const WALL_NOW = new Date('2026-12-16T00:00:00Z');
const CUTOFF = new Date('2026-12-15T23:00:00Z');

const backfill = (
  over: {
    recorded?: readonly number[];
    keptWithoutRun?: readonly number[];
    unreadable?: readonly number[];
    // How far an earlier pass got, kept between starts.
    mark?: { through: Date | null };
  } = {},
) => {
  const mark = over.mark ?? { through: null };
  const added: Correction[] = [];
  const read: number[] = [];
  const withoutRun: string[] = (over.keptWithoutRun ?? []).map(
    (number) => `review:${6_277_538_000 + number}`,
  );
  const recordedKeys = new Set(
    (over.recorded ?? []).map((number) => `review:${6_277_538_000 + number}`),
  );
  const asked: (readonly [Date | null, Date])[] = [];
  const numberOf = (pullRequest: string): number =>
    Number(pullRequest.slice(pullRequest.lastIndexOf('/') + 1));
  const recording = new RecordCorrections(
    partial<WorkPort>({
      taskWithPullRequest: async (_, pullRequest) =>
        taskOf(numberOf(pullRequest)),
      task: async (id) => ({
        id,
        workspaceId: WORKSPACE,
        teamId: TeamId.of('team_1'),
        lineId: LINE,
        title: 'A tidepool change',
        finishedAt: null,
        pullRequests: [],
      }),
      producingRuns: async (taskId) => {
        const number = Number(taskId.value.replace('task_', ''));
        const at = ON_RECORD.find(
          (each) => numberOf(each.pullRequest) === number,
        )?.at;

        return at ? [...runsOf(number, at)] : [];
      },
      agentRunBefore: async () => null,
    }),
    partial<PeoplePort>({}),
    partial<LinesPort>({
      line: async () =>
        partial<MaintainedLine>({ id: LINE, repositories: [REPOSITORY] }),
    }),
    partial<CorrectionRepository>({
      withKey: async (taskId, key) =>
        added.find((each) => each.taskId.equals(taskId) && each.key === key) ??
        null,
      add: async (correction) => {
        added.push(correction);
      },
      readCauseLater: async () => {},
    }),
    partial<CorrectionsWithoutRunPort>({
      add: async (said) => {
        withoutRun.push(said.key);
      },
      remove: async () => {},
    }),
    partial<TaskGroupingRepository>({ ofTaskLocked: async () => null }),
    { generate: () => `correction_${added.length}` },
    { inTransaction: (work) => work() },
    partial<LoggerPort>({ info: vi.fn(), warn: vi.fn() }),
    {
      now: () => new Date(Date.parse('2026-12-16T00:00:00Z') + APP_AHEAD_MS),
      sleep: async () => {},
    },
    { mergedAt: async () => new Map() },
  );
  const reviewRecorded = vi.fn(async () => {});
  const service = new RecordMissedReviews(
    partial<MissedReviewsPort>({
      requestingChangesBetween: async (after, before) => {
        asked.push([after, before]);

        return ON_RECORD.filter(
          (each) => (after === null || each.at > after) && each.at < before,
        );
      },
      read: async (review): Promise<SaidReview> => {
        read.push(numberOf(review.pullRequest));

        if (over.unreadable?.includes(numberOf(review.pullRequest))) {
          throw new Error('GitHub is unavailable');
        }

        return {
          workspaceId: review.workspaceId,
          pullRequest: review.pullRequest,
          reviewId: review.reviewId,
          state: 'changes-requested',
          body: ASKED,
          byBot: false,
          outside: false,
          commitId: firstHeadOf(numberOf(review.pullRequest)),
          submittedAt: review.at,
        };
      },
    }),
    partial<CorrectionRepository>({
      withKeyIn: async (_, key) => [
        ...added.filter((each) => each.key === key),
        ...(recordedKeys.has(key) ? [partial<Correction>({ key })] : []),
      ],
    }),
    partial<CorrectionsWithoutRunPort>({
      keptIn: async (_, key) => withoutRun.includes(key),
    }),
    recording,
    { reviewRecorded },
    {
      through: async () => mark.through,
      advance: async (through) => {
        mark.through =
          mark.through && mark.through > through ? mark.through : through;
      },
    },
    { now: () => WALL_NOW },
    partial<LoggerPort>({ info: vi.fn(), warn: vi.fn() }),
  );

  return { service, added, read, reviewRecorded, asked, mark };
};

describe('recording reviews missed before R11-P3-3', () => {
  it('reads every review on record up to an hour ago, since an install drops them until it runs R11-P3-3, and leaves newer ones to the webhook', async () => {
    const { service, asked } = backfill();

    await service.recordMissed();

    expect(asked).toEqual([[null, CUTOFF]]);
    expect(LEFT_TO_THE_WEBHOOK_MS).toBe(60 * 60_000);
  });

  it('marks how far a clean pass got, so the next start reads only reviews after it, less the overlap', async () => {
    const first = backfill();

    await first.service.recordMissed();

    expect(first.mark.through).toEqual(CUTOFF);

    const second = backfill({ mark: first.mark });

    expect(await second.service.recordMissed()).toEqual({
      recorded: 0,
      failed: 0,
    });
    expect(second.asked).toEqual([
      [new Date(CUTOFF.getTime() - BACKFILL_OVERLAP_MS), CUTOFF],
    ]);
    expect(second.read).toEqual([]);
  });

  it('leaves the mark where it was after a pass a review failed', async () => {
    const fresh = backfill({ unreadable: [PULLS[0]] });

    await fresh.service.recordMissed();

    expect(fresh.mark.through).toBeNull();

    const earlier = new Date('2026-12-01T00:00:00Z');
    const marked = backfill({
      unreadable: [PULLS[0]],
      mark: { through: earlier },
    });

    await marked.service.recordMissed();

    expect(marked.mark.through).toEqual(earlier);
  });

  it('records a review in the overlap once, reading GitHub for none already kept', async () => {
    const { service, added, read, mark, asked } = backfill();

    await service.recordMissed();
    // The last two reviews fall within the overlap of a mark half an hour after the last.
    mark.through = new Date(
      reviewedAt(PULLS.length - 1).getTime() + 30 * 60_000,
    );

    expect(await service.recordMissed()).toEqual({ recorded: 0, failed: 0 });
    expect(asked[1]?.[0]).toEqual(
      new Date(reviewedAt(PULLS.length - 1).getTime() - 30 * 60_000),
    );
    expect(added).toHaveLength(PULLS.length);
    expect(read).toHaveLength(PULLS.length);
  });

  it('records r11-c’s 13 CHANGELOG reviews on the first Implementation run, whose head each reviewed, though GitHub timed them before it', async () => {
    const { service, added, reviewRecorded } = backfill();

    expect(await service.recordMissed()).toEqual({ recorded: 13, failed: 0 });
    expect(
      added.map((each) => [each.taskId.value, each.runId.value, each.text]),
    ).toEqual(
      PULLS.map((number) => [
        taskOf(number).value,
        firstRunOf(number).value,
        ASKED,
      ]),
    );
    expect(added.every((each) => each.stationId.equals(IMPLEMENTATION))).toBe(
      true,
    );
    expect(added.map((each) => each.at)).toEqual(
      ON_RECORD.map((each) => each.at),
    );
    expect(reviewRecorded).toHaveBeenCalledTimes(13);
  });

  it('records each review once when it runs again', async () => {
    const { service, added, read } = backfill();

    await service.recordMissed();
    expect(await service.recordMissed()).toEqual({ recorded: 0, failed: 0 });

    expect(added).toHaveLength(13);
    expect(read).toHaveLength(13);
  });

  it('counts a review GitHub would not give as failed, so the worker tries again', async () => {
    const { service, added } = backfill({ unreadable: [605] });

    expect(await service.recordMissed()).toEqual({ recorded: 12, failed: 1 });
    expect(added).toHaveLength(12);
  });

  it('does not read again a review already recorded or kept without a run', async () => {
    const { service, added, read } = backfill({
      recorded: [605],
      keptWithoutRun: [607],
    });

    expect(await service.recordMissed()).toEqual({ recorded: 11, failed: 0 });
    expect(read).not.toContain(605);
    expect(read).not.toContain(607);
    expect(added.map((each) => each.taskId.value)).not.toContain('task_605');
  });
});
