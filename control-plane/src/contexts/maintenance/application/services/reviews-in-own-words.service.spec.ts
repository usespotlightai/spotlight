import { ReviewsInOwnWords } from '@maintenance/application/services/reviews-in-own-words.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import { CorrectionVersionConflictError } from '@maintenance/domain/exceptions/correction-version-conflict.error';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import { TaskGroupingVersionConflictError } from '@maintenance/domain/exceptions/task-grouping-version-conflict.error';
import {
  NOT_A_PATTERN,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-15T02:00:00.000Z');

const TASK = TaskId.of('task_1');

const NOTICE =
  '**Spotlight could not confirm this note’s checks from the run’s commands.**\n- It says the typecheck passes, but the run piped its last typecheck command, `npm run typecheck`, into `head`, which hides whether it failed.\nRun them again before relying on the note.';

const OWN = 'The branch conflicts with its base in CHANGELOG.md. Rebase it.';

const reviewOf = (classified: boolean) => {
  const recorded = Correction.noted({
    id: CorrectionId.of('corr_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_implementation'),
    taskId: TASK,
    runId: RunId.of('run_implementation'),
    source: 'agent-review',
    key: 'agent-review:run_review',
    text: `${OWN}\n\n${NOTICE}`,
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: 4,
    author: null,
    at: NOW,
  });

  return recorded.classifiedAs(
    classified
      ? patternClassification({
          key: 'incomplete-command-verification',
          summary: 'The agent piped its checks into head.',
          type: 'station',
        })
      : NOT_A_PATTERN,
  );
};

const patternHolding = (correction: Correction, holds = false) => {
  const left = partial<Pattern>({ has: () => false });

  return {
    left,
    pattern: partial<Pattern>({
      has: (id) => id.equals(correction.id),
      holdsFoundCauses: holds,
      without: () => left,
    }),
  };
};

const rereading = (
  review: Correction,
  over: {
    words?: string | null;
    holds?: boolean;
    unreadable?: string;
    conflicts?: Error[];
  } = {},
) => {
  const queued = new Set([review.id.value]);
  const heldUntil = new Map<string, Date>();
  const saved: Correction[] = [];
  const savedPatterns: Pattern[] = [];
  const groupings: TaskGrouping[] = [];
  const { apart, logged } = entriesApart(() => NOW);
  const { left, pattern } = patternHolding(review, over.holds);
  const grouping = TaskGrouping.decided({
    taskId: TASK,
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
  }).grouped();

  const job = new ReviewsInOwnWords(
    {
      due: async (_limit, _now, except) =>
        [
          ...(over.unreadable === undefined
            ? []
            : [
                {
                  id: CorrectionId.of(over.unreadable),
                  workspaceId: WorkspaceId.of('ws_0'),
                },
              ]),
          ...(queued.has(review.id.value) ? [review] : []),
        ].filter((each) => !except.includes(each.id.value)),
      find: async (id) => {
        if (id.value === over.unreadable) {
          throw new Error('unreadable');
        }
        return review;
      },
      heldUntil: async (id, at) => {
        heldUntil.set(id.value, at);
      },
      reread: async (id) => {
        queued.delete(id.value);
      },
    },
    {
      save: async (correction) => {
        const conflict = over.conflicts?.pop();

        if (conflict) {
          throw conflict;
        }
        saved.push(correction);
      },
    },
    {
      ofLineLocked: async () => [pattern],
      save: async (each) => {
        savedPatterns.push(each);
      },
    },
    {
      ofTaskLocked: async () => grouping,
      save: async (each) => {
        groupings.push(each);
      },
    },
    { ownWordsAt: async () => (over.words === undefined ? OWN : over.words) },
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
    { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    apart,
  );

  return {
    job,
    queued,
    heldUntil,
    saved,
    savedPatterns,
    groupings,
    left,
    logged,
  };
};

describe('ReviewsInOwnWords, an agent’s review read again in the reviewer’s own words (R11-P3-59)', () => {
  it('takes a review classified on Spotlight’s notice out of its pattern, and groups it again on the reviewer’s words', async () => {
    const { job, queued, saved, savedPatterns, groupings, left } = rereading(
      reviewOf(true),
    );

    await job.processDue();

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      text: OWN,
      classified: false,
      faultsItsRun: false,
    });
    expect(savedPatterns).toEqual([left]);
    expect(groupings).toHaveLength(1);
    expect(queued.size).toBe(0);
  });

  it('puts a review that found no mistake in the reviewer’s words, without grouping it again', async () => {
    const { job, saved, savedPatterns, groupings } = rereading(reviewOf(false));

    await job.processDue();

    expect(saved[0]).toMatchObject({
      text: OWN,
      classification: NOT_A_PATTERN,
    });
    expect(savedPatterns).toEqual([]);
    expect(groupings).toEqual([]);
  });

  it('tries again later while a pattern being filed or fixed keeps its members', async () => {
    const { job, queued, heldUntil, saved } = rereading(reviewOf(true), {
      holds: true,
    });

    await job.processDue();

    expect(saved).toEqual([]);
    expect(queued.size).toBe(1);
    expect(heldUntil.get('corr_1')).toEqual(
      new Date(NOW.getTime() + 10 * 60_000),
    );
  });

  it('leaves a review whose note no station wrote as it is', async () => {
    const { job, queued, saved } = rereading(reviewOf(true), { words: null });

    await job.processDue();

    expect(saved).toEqual([]);
    expect(queued.size).toBe(0);
  });

  it.each([
    ['correction', new CorrectionVersionConflictError()],
    ['pattern', new PatternVersionConflictError()],
    ['grouping', new TaskGroupingVersionConflictError()],
  ])(
    'reads a review again in the next pass when another writer changed its %s first',
    async (_name, conflict) => {
      const { job, queued, saved, logged } = rereading(reviewOf(true), {
        conflicts: [conflict],
      });

      await job.processDue();
      expect(queued.size).toBe(1);

      await job.processDue();
      expect(queued.size).toBe(0);
      expect(saved).toHaveLength(1);
      expect(logged).toEqual([]);
    },
  );

  it('reads the reviews of the others again when one cannot be read, and leaves that one out for a while', async () => {
    const { job, queued, saved, logged } = rereading(reviewOf(true), {
      unreadable: 'corr_0',
    });

    await job.processDue();
    await job.processDue();

    expect(queued.size).toBe(0);
    expect(saved).toHaveLength(1);
    expect(logged).toMatchObject([{ entry: 'corr_0', workspaceId: 'ws_0' }]);
  });

  it('reads no review once the process stops, and leaves it on the queue', async () => {
    const { job, saved, queued } = rereading(reviewOf(true));

    await job.processDue(AbortSignal.abort());

    expect(saved).toEqual([]);
    expect(queued.size).toBe(1);
  });
});
