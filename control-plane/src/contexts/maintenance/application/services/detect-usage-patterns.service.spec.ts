import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type {
  UsageRunsPlace,
  UsageRunsPort,
} from '@maintenance/application/ports/usage-runs.port';
import { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { UsageRun } from '@maintenance/domain/value-objects/usage-run';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const HOUR_MS = 60 * 60 * 1000;

const BUILD = { id: StationId.of('station_build'), name: 'Implementation' };

const REVIEW = { id: StationId.of('station_review'), name: 'Review' };

const LINE: MaintainedLine = {
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  name: 'Default',
  repositories: ['acme/api'],
  enabled: true,
  files: false,
  maxOpen: 2,
  needsStation: false,
  station: BUILD,
  stations: [BUILD, REVIEW],
};

let made = 0;

const run = (
  cost: number,
  hoursAgo: number,
  agentFingerprint = 'config_old',
): UsageRun => {
  made += 1;
  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(`task_${made % 4}`),
    beganAt: new Date(NOW.getTime() - hoursAgo * HOUR_MS),
    accepted: true,
    cost: { amount: cost, currency: 'USD' },
    tokens: { input: 1_000, output: 100, cacheRead: 0, cacheWrite: 0 },
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    agentFingerprint,
  };
};

const costly = (): UsageRun[] => [
  ...Array.from({ length: 30 }, (_, index) => run(0.32, 400 - index)),
  ...Array.from({ length: 10 }, (_, index) => run(0.84, 10 - index)),
];

const cheap = (): UsageRun[] =>
  Array.from({ length: 40 }, (_, index) => run(0.32, 400 - index));

const valueOf = (pattern: Pattern | undefined): number | null =>
  pattern?.evidence.source === 'usage'
    ? pattern.evidence.finding.measure.value
    : null;

const progressOf = (pattern: Pattern | undefined) =>
  pattern?.evidence.source === 'usage' ? pattern.evidence.settling : null;

class Patterns {
  readonly stored = new Map<string, Pattern>();
  readonly saved: Pattern[] = [];
  failing: Error | null = null;

  readonly port = partial<PatternRepository>({
    ofLine: async (lineId) =>
      [...this.stored.values()].filter((each) => each.lineId.equals(lineId)),
    add: async (pattern) => {
      this.stored.set(pattern.key, pattern);
    },
    save: async (pattern) => {
      if (this.failing) {
        throw this.failing;
      }
      this.saved.push(pattern);
      if (pattern.isWithdrawn) {
        this.stored.delete(pattern.key);
      } else {
        this.stored.set(pattern.key, pattern);
      }
    },
  });
}

const detection = (input: {
  patterns: Patterns;
  runs: Readonly<Record<string, readonly UsageRun[]>>;
  afterFix?: readonly UsageRun[];
  line?: MaintainedLine;
  reported?: unknown[];
  reads?: UsageRunsPlace[];
  now?: Date;
}) => {
  const now = input.now ?? NOW;
  const line = input.line ?? LINE;
  const runs: UsageRunsPort = {
    baselineRuns: 30,
    latest: async (place) => {
      input.reads?.push(place);
      return input.runs[place.stationId.value] ?? [];
    },
    firstAfter: async (_place, read) =>
      (input.afterFix ?? [])
        .filter(
          (each) =>
            each.beganAt.getTime() > read.after.getTime() &&
            (read.otherThan === null ||
              (each.agentFingerprint !== null &&
                each.agentFingerprint !== read.otherThan)),
        )
        .slice(0, read.count),
  };
  const lines: LinesPort = {
    line: async () => line,
    all: async () => [line],
  };
  let id = 0;

  return new DetectUsagePatterns(
    input.patterns.port,
    runs,
    lines,
    {
      generate: () => {
        id += 1;
        return `pattern_${id}`;
      },
    },
    { now: () => now, sleep: async () => {} },
    {
      report: (error) => {
        input.reported?.push(error);
      },
    },
  );
};

const surfacedAt = async (
  patterns: Patterns,
  runs = costly(),
): Promise<Pattern> => {
  await detection({ patterns, runs: { station_build: runs } }).sweep();
  const [pattern] = patterns.stored.values();

  return pattern;
};

describe('detecting usage patterns', () => {
  it('adds a pattern for a station whose runs cost twice their baseline', async () => {
    const patterns = new Patterns();

    await detection({
      patterns,
      runs: { station_build: costly(), station_review: cheap() },
    }).sweep();

    expect(
      [...patterns.stored.values()].map((each) => [each.key, each.state]),
    ).toEqual([['usage:cost-outlier:station_build', 'surfaced']]);
  });

  it('reads the runs of each station of each line, within its team', async () => {
    const reads: UsageRunsPlace[] = [];

    await detection({ patterns: new Patterns(), runs: {}, reads }).sweep();

    expect(
      reads.map((each) => [
        each.workspaceId.value,
        each.teamId.value,
        each.stationId.value,
      ]),
    ).toEqual([
      ['ws_1', 'team_1', 'station_build'],
      ['ws_1', 'team_1', 'station_review'],
    ]);
  });

  it('watches a pattern on a line that does not maintain itself', async () => {
    const patterns = new Patterns();

    await detection({
      patterns,
      runs: { station_build: costly() },
      line: { ...LINE, enabled: false },
    }).sweep();

    expect([...patterns.stored.values()].map((each) => each.state)).toEqual([
      'watching',
    ]);
  });

  it('measures a known pattern again, and saves it only when the finding changed', async () => {
    const patterns = new Patterns();
    const runs = costly();
    const known = await surfacedAt(patterns, runs);

    await detection({ patterns, runs: { station_build: runs } }).sweep();
    expect(patterns.saved).toEqual([]);

    const costlier = [
      ...costly().slice(0, 30),
      ...Array.from({ length: 10 }, (_, index) => run(1.5, 10 - index)),
    ];
    await detection({ patterns, runs: { station_build: costlier } }).sweep();

    expect(patterns.saved.map((each) => each.id)).toEqual([known.id]);
    expect(valueOf(patterns.stored.get(known.key))).toBe(1.5);
  });

  it('settles a fixing pattern on the first runs of a new config after its fix', async () => {
    const patterns = new Patterns();
    const known = await surfacedAt(patterns);
    patterns.stored.set(known.key, known.filed({ kind: 'search' }, NOW));
    const onNewConfig = Array.from({ length: 10 }, (_, index) =>
      run(0.3, -index - 1, 'config_new'),
    );

    await detection({
      patterns,
      runs: { station_build: costly() },
      afterFix: onNewConfig.slice(0, 9),
    }).sweep();
    expect(patterns.stored.get(known.key)?.state).toBe('fixing');
    expect(progressOf(patterns.stored.get(known.key))).toEqual({
      runs: 9,
      waitingFor: 'runs-on-new-config',
    });

    await detection({
      patterns,
      runs: { station_build: costly() },
      afterFix: onNewConfig,
    }).sweep();
    expect(patterns.stored.get(known.key)?.state).toBe('resolved');
  });

  it('settles on the runs of any config once its fix is older than the bound', async () => {
    const patterns = new Patterns();
    const known = await surfacedAt(patterns);
    patterns.stored.set(known.key, known.filed({ kind: 'search' }, NOW));
    const onSameConfig = Array.from({ length: 10 }, (_, index) =>
      run(0.3, -index - 1),
    );

    await detection({
      patterns,
      runs: { station_build: costly() },
      afterFix: onSameConfig,
      now: new Date(NOW.getTime() + 13 * 24 * HOUR_MS),
    }).sweep();
    expect(patterns.stored.get(known.key)?.state).toBe('fixing');
    expect(progressOf(patterns.stored.get(known.key))).toEqual({
      runs: 0,
      waitingFor: 'runs-on-new-config',
    });

    await detection({
      patterns,
      runs: { station_build: costly() },
      afterFix: onSameConfig,
      now: new Date(NOW.getTime() + 14 * 24 * HOUR_MS),
    }).sweep();
    expect(patterns.stored.get(known.key)?.state).toBe('resolved');
  });

  it('reads further when the first runs after its fix are all on one task, up to a cap', async () => {
    const onOneTask = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...run(0.3, -index - 1, 'config_new'),
        taskId: TaskId.of('task_same'),
      }));
    const another = (hoursAhead: number) => ({
      ...run(0.3, -hoursAhead, 'config_new'),
      taskId: TaskId.of('task_other'),
    });
    const settledAfter = async (afterFix: readonly UsageRun[]) => {
      const patterns = new Patterns();
      const known = await surfacedAt(patterns);
      patterns.stored.set(known.key, known.filed({ kind: 'search' }, NOW));

      await detection({
        patterns,
        runs: { station_build: costly() },
        afterFix,
      }).sweep();

      return patterns.stored.get(known.key);
    };

    expect((await settledAfter([...onOneTask(50), another(51)]))?.state).toBe(
      'resolved',
    );

    const capped = await settledAfter([...onOneTask(200), another(201)]);

    expect(capped?.state).toBe('fixing');
    expect(progressOf(capped)).toEqual({
      runs: 10,
      waitingFor: 'another-task',
    });
  });

  it('swallows a version conflict and reports any other failure, and goes on with the next station', async () => {
    const patterns = new Patterns();
    const known = await surfacedAt(patterns);
    const reported: unknown[] = [];
    const costlier = [
      ...costly().slice(0, 30),
      ...Array.from({ length: 10 }, (_, index) => run(1.5, 10 - index)),
    ];

    patterns.failing = new PatternVersionConflictError();
    await detection({
      patterns,
      runs: { station_build: costlier, station_review: costly() },
      reported,
    }).sweep();

    expect(reported).toEqual([]);
    expect(patterns.stored.has('usage:cost-outlier:station_review')).toBe(true);

    patterns.failing = new Error('the database is down');
    await detection({
      patterns,
      runs: { station_build: costlier },
      reported,
    }).sweep();

    expect(reported).toEqual([patterns.failing]);
    expect(valueOf(patterns.stored.get(known.key))).toBe(0.84);
  });

  it('withdraws every pattern of a line whose station is no longer on it, whatever its state', async () => {
    const patterns = new Patterns();
    const known = await surfacedAt(patterns);
    const resolved = known
      .filed({ kind: 'search' }, NOW)
      .settledBy({ kind: 'under' }, NOW);
    patterns.stored.set(known.key, resolved);

    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [REVIEW], station: REVIEW },
    }).sweep();

    expect(patterns.saved.map((each) => [each.id, each.isWithdrawn])).toEqual([
      [known.id, true],
    ]);
    expect(patterns.stored.size).toBe(0);
  });
});
