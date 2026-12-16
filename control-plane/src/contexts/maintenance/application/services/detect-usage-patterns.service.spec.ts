import { UsageReadCutError } from '@maintenance/application/errors/usage-read-cut.error';
import { UsageReadUnreadError } from '@maintenance/application/errors/usage-read-unread.error';
import type {
  HandOffsPort,
  SentBackRead,
  TaskRunsRead,
} from '@maintenance/application/ports/hand-offs.port';
import type {
  FailedChecksRead,
  HandedOverChecksPort,
} from '@maintenance/application/ports/handed-over-checks.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { StationAsksPort } from '@maintenance/application/ports/station-asks.port';
import type {
  UsageDigestsPort,
  UsageDigestsRead,
} from '@maintenance/application/ports/usage-digests.port';
import type { UsageMemoriesPort } from '@maintenance/application/ports/usage-memories.port';
import type {
  LatestRunsRead,
  RunsAfterRead,
  RunsBeforeRead,
  UsageRunsPlace,
  UsageRunsPort,
} from '@maintenance/application/ports/usage-runs.port';
import type {
  HandoverNote,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  RunDigest,
  type RunDigestState,
  type EarlyRead,
  type EarlyReads,
  type WastedLookup,
  type WastedLookups,
  type ToolFailure,
  type ToolLoop,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  NOT_A_PATTERN,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type {
  RunIdentity,
  RecordedRun,
} from '@maintenance/domain/value-objects/digest-read';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import type { FailedCheck } from '@maintenance/domain/value-objects/failed-check';
import type { FailedToolCall } from '@maintenance/domain/value-objects/failed-tool-call';
import type { HandOffRun } from '@maintenance/domain/value-objects/hand-off-run';
import type { LoopedToolCall } from '@maintenance/domain/value-objects/looped-tool-call';
import type { RunTrigger } from '@maintenance/domain/value-objects/run-trigger';
import type { SetupTime } from '@maintenance/domain/value-objects/setup-time';
import type { StationAsk } from '@maintenance/domain/value-objects/station-ask';
import type {
  MemoryReview,
  UsageMemory,
  UsageRun,
  UsageRunsKept,
} from '@maintenance/domain/value-objects/usage-run';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

// The config change its search proposed merged at NOW, so its settling counts from then.
const MERGED_NOW = {
  pullRequest: PullRequestUrl.of('https://github.com/acme/config/pull/7'),
  files: null,
  mergedAt: NOW,
  basedOn: null,
  fingerprint: null,
  liveSince: null,
};

const HOUR_MS = 60 * 60 * 1000;

const BUILD = {
  id: StationId.of('station_build'),
  name: 'Implementation',
  prompt: null,
  delivers: 'itself' as const,
  deliveryNote: null,
};

const REVIEW = {
  id: StationId.of('station_review'),
  name: 'Review',
  prompt: null,
  delivers: 'itself' as const,
  deliveryNote: null,
};

const LINE: MaintainedLine = {
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  name: 'Default',
  repositories: ['acme/api'],
  enabled: true,
  files: false,
  searches: false,
  maxOpen: 2,
  searchMaxOpen: 1,
  needsStation: false,
  stationWarning: null,
  stationDelivers: null,
  station: BUILD,
  stations: [BUILD, REVIEW],
  source: null,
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
    succeeded: true,
    cost: { amount: cost, currency: 'USD' },
    tokens: { input: 1_000, output: 100, cacheRead: 0, cacheWrite: 0 },
    context: null,
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    agentFingerprint,
    skills: [],
    skillsRead: [],
    tools: [],
    toolsUsed: [],
    memories: { briefed: [], duringRun: [] },
  };
};

const costly = (): UsageRun[] => [
  ...Array.from({ length: 30 }, (_, index) => run(0.32, 400 - index)),
  ...Array.from({ length: 10 }, (_, index) => run(0.84, 10 - index)),
];

const cheap = (): UsageRun[] =>
  Array.from({ length: 40 }, (_, index) => run(0.32, 400 - index));

const KEPT: Readonly<Record<UsageRunsKept, (run: UsageRun) => boolean>> = {
  any: () => true,
  priced: (each) => each.cost !== null,
  'reads-known': (each) => each.skillsRead !== null,
  'context-known': (each) => each.context !== null,
};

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
  conflicts = 0;

  readonly port = partial<PatternRepository>({
    ofLine: async (lineId) =>
      [...this.stored.values()].filter((each) => each.lineId.equals(lineId)),
    add: async (pattern) => {
      this.stored.set(pattern.key, pattern);
    },
    save: async (pattern) => {
      if (this.conflicts > 0) {
        this.conflicts -= 1;
        throw new PatternVersionConflictError();
      }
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
  handOffs?: readonly HandOffRun[];
  handOffReads?: (SentBackRead | TaskRunsRead)[];
  handOffsCut?: {
    readonly at: StationId;
    readonly read: 'sent-back' | 'task-runs';
  };
  corrections?: readonly Correction[];
  handoverNotes?: readonly HandoverNote[];
  failed?: Readonly<Record<string, readonly FailedCheck[]>>;
  checksCut?: boolean;
  checkReads?: Pick<FailedChecksRead, 'after' | 'until'>[];
  asks?: Readonly<Record<string, readonly StationAsk[]>>;
  asksCut?: boolean;
  toolFailures?: Readonly<Record<string, readonly FailedToolCall[]>>;
  digestsCut?: true | Date | 'runs without a digest';
  setupRuns?: Readonly<Record<string, readonly RunIdentity[]>>;
  digestsUnread?: number;
  digestReads?: UsageDigestsRead[];
  toolLoops?: Readonly<Record<string, readonly LoopedToolCall[]>>;
  earlyReadRuns?: Readonly<Record<string, readonly EarlyReadRun[]>>;
  wastedLookupRuns?: Readonly<Record<string, readonly WastedLookupRun[]>>;
  line?: MaintainedLine;
  reported?: unknown[];
  reads?: [UsageRunsPlace, LatestRunsRead][];
  afterReads?: RunsAfterRead[];
  beforeReads?: RunsBeforeRead[];
  memories?: readonly UsageMemory[];
  review?: MemoryReview | null;
  latest?: MemoryReview | null;
  reviewed?: string[];
  now?: Date;
}) => {
  const now = input.now ?? NOW;
  const line = input.line ?? LINE;
  const runs: UsageRunsPort = {
    baselineRuns: 30,
    latest: async (place, read) => {
      input.reads?.push([place, read]);
      return (input.runs[place.stationId.value] ?? [])
        .filter(KEPT[read.kept])
        .slice(-read.count);
    },
    lastBefore: async (place, read) => {
      input.beforeReads?.push(read);
      return [...(input.runs[place.stationId.value] ?? [])]
        .sort((a, b) => a.beganAt.getTime() - b.beganAt.getTime())
        .filter(
          (each) =>
            KEPT[read.kept](each) &&
            each.beganAt.getTime() >= read.from.getTime() &&
            each.beganAt.getTime() < read.before.getTime() &&
            each.agentFingerprint !== null &&
            read.setups.includes(each.agentFingerprint),
        )
        .slice(-read.count);
    },
    firstAfter: async (_place, read) => {
      input.afterReads?.push(read);
      return (input.afterFix ?? [])
        .filter(
          (each) =>
            KEPT[read.kept](each) &&
            each.beganAt.getTime() > read.after.getTime() &&
            // A run's label stands for both its station and its agent config.
            (read.notOn === null ||
              (each.agentFingerprint !== null &&
                each.agentFingerprint !== read.notOn)) &&
            (read.otherThan === null ||
              (each.agentFingerprint !== null &&
                each.agentFingerprint !== read.otherThan)),
        )
        .slice(0, read.count);
    },
  };
  const memories: UsageMemoriesPort = {
    ofTeam: async (team, ids) =>
      (input.memories ?? []).filter(
        (each) => team.teamId.equals(line.teamId) && ids.includes(each.id),
      ),
    standingSinceOf: async (team, ids) =>
      new Map(
        (input.memories ?? []).flatMap((each) =>
          team.teamId.equals(line.teamId) &&
          ids.includes(each.id) &&
          each.standing
            ? [[each.id, each.standingSince] as const]
            : [],
        ),
      ),
    latestReviewsOf: async (_team, revisionIds) => {
      input.reviewed?.push(`latest of ${revisionIds.join(', ')}`);
      const { latest } = input;

      return new Map(
        latest ? revisionIds.map((each) => [each, latest] as const) : [],
      );
    },
    reviewIn: async (_team, change) => {
      input.reviewed?.push(`${change.revisionId} in ${change.retirementId}`);
      return input.review ?? null;
    },
  };
  const lines: LinesPort = {
    line: async () => line,
    all: async () => [line],
    countOfTeam: async () => 1,
  };
  let id = 0;

  let readingAt: StationId | null = null;
  const cutAt = (read: 'sent-back' | 'task-runs') =>
    readingAt !== null &&
    input.handOffsCut?.read === read &&
    input.handOffsCut.at.equals(readingAt);
  const handOffs: HandOffsPort = {
    sentBack: async (_place, read) => {
      input.handOffReads?.push(read);
      readingAt = read.stationId;
      return {
        runs: (input.handOffs ?? []).filter((each) => {
          const within = (at: Date | null | undefined) =>
            !!at &&
            at.getTime() >= read.from.getTime() &&
            at.getTime() <= read.until.getTime();
          const passedBack =
            within(each.passed?.at) &&
            (input.handOffs ?? []).some(
              (earlier) =>
                earlier.taskId.equals(each.taskId) &&
                each.passed !== null &&
                earlier.stationId.equals(each.passed.to) &&
                earlier.beganAt.getTime() < each.beganAt.getTime(),
            );

          return (
            each.stationId.equals(read.stationId) &&
            (within(each.sentBackAt) || passedBack)
          );
        }),
        cut: cutAt('sent-back'),
      };
    },
    ofTasks: async (_place, read) => {
      input.handOffReads?.push(read);
      return {
        runs: (input.handOffs ?? []).filter((each) =>
          read.taskIds.some((taskId) => taskId.equals(each.taskId)),
        ),
        cut: cutAt('task-runs'),
      };
    },
  };
  const corrections = partial<CorrectionRepository>({
    ofTasks: async (taskIds) =>
      (input.corrections ?? []).filter((each) =>
        taskIds.some((taskId) => taskId.equals(each.taskId)),
      ),
  });

  const checks: HandedOverChecksPort = {
    failedBetween: async (place, read) => {
      input.checkReads?.push({ after: read.after, until: read.until });
      return input.checksCut === true
        ? {
            kind: 'cut',
            cap: { most: read.perCheck, of: 'failures of one check' },
          }
        : {
            kind: 'read',
            failures: (input.failed?.[place.stationId.value] ?? []).filter(
              (each) =>
                each.beganAt.getTime() > read.after.getTime() &&
                each.beganAt.getTime() <= read.until.getTime(),
            ),
          };
    },
  };
  const asks: StationAsksPort = {
    askedBetween: async (place, read) =>
      input.asksCut === true
        ? { kind: 'cut', cap: { most: read.asks, of: 'asks' } }
        : {
            kind: 'read',
            asks: (input.asks?.[place.stationId.value] ?? []).filter(
              (each) =>
                each.askedAt.getTime() > read.after.getTime() &&
                each.askedAt.getTime() <= read.until.getTime(),
            ),
          },
  };
  const digests: UsageDigestsPort = {
    between: async (place, read) => {
      input.digestReads?.push(read);
      const station = place.stationId.value;
      const within = (each: RunIdentity) =>
        each.beganAt.getTime() > read.after.getTime() &&
        each.beganAt.getTime() <= read.until.getTime();
      const unreadAt = new Date(read.until.getTime() - HOUR_MS);
      const unread = (index: number): RunIdentity => ({
        runId: RunId.of(`run_unread_${index}`),
        taskId: TaskId.of('task_unread'),
        beganAt: unreadAt,
      });
      const runs: RecordedRun[] = [
        ...(input.toolFailures?.[station] ?? [])
          .filter(within)
          .map((each) =>
            recordedRunOf(each, { failures: [toolFailureOf(each)] }),
          ),
        ...(input.toolLoops?.[station] ?? [])
          .filter(within)
          .map((each) => recordedRunOf(each, { loops: [toolLoopOf(each)] })),
        ...(input.setupRuns?.[station] ?? [])
          .filter(within)
          .map((each) => recordedRunOf(each, { setup: SLOW_SETUP })),
        ...(input.earlyReadRuns?.[station] ?? [])
          .filter((each) => within(each.run))
          .map((each) =>
            recordedRunOf(each.run, {
              earlyReads: {
                reads: each.reads,
                droppedReads: 0,
                changed: true,
                calls: 9,
                cost: { amount: 0.2, currency: 'USD' },
              },
            }),
          ),
        ...(input.wastedLookupRuns?.[station] ?? [])
          .filter((each) => within(each.run))
          .map((each) =>
            recordedRunOf(each.run, {
              wastedLookups: { pairs: each.pairs, droppedPairs: 0 },
              agentFingerprint: each.agentFingerprint,
            }),
          ),
        ...Array.from({ length: input.digestsUnread ?? 0 }, (_, index) =>
          recordedRunOf(unread(index), { state: 'unreadable' }),
        ),
        ...(input.digestsCut === 'runs without a digest'
          ? [
              {
                ...unread(-1),
                agentFingerprint: null,
                attempts: [1],
                digests: [],
              },
            ]
          : []),
      ];

      const completeSince =
        input.digestsCut === true
          ? read.until
          : input.digestsCut instanceof Date
            ? input.digestsCut
            : null;

      return completeSince
        ? {
            runs: runs.filter(
              (each) => each.beganAt.getTime() >= completeSince.getTime(),
            ),
            cut: { cap: { most: read.runs, of: 'runs' }, completeSince },
          }
        : { runs, cut: null };
    },
  };
  const work = partial<WorkPort>({
    taskNames: async (taskIds) =>
      new Map(taskIds.map((each) => [each.value, `Title of ${each.value}`])),
    handoverNotes: async (runIds) =>
      (input.handoverNotes ?? []).filter((each) =>
        runIds.some((runId) => runId.equals(each.runId)),
      ),
    triggersOf: async (runIds) => {
      const all = input.handOffs ?? [];

      return new Map(
        runIds.map((runId): [string, RunTrigger] => {
          const run = all.find((each) => each.runId.equals(runId));
          const earlier = all.filter(
            (each) =>
              run !== undefined &&
              each.taskId.equals(run.taskId) &&
              each.beganAt.getTime() < run.beganAt.getTime(),
          );
          const before = itemAt(earlier, earlier.length - 1);

          return [
            runId.value,
            run && before?.passed?.to.equals(run.stationId)
              ? {
                  kind: 'hand-over',
                  runId: before.runId,
                  stationId: before.stationId,
                }
              : { kind: 'request' },
          ];
        }),
      );
    },
  });

  return new DetectUsagePatterns(
    input.patterns.port,
    runs,
    handOffs,
    checks,
    asks,
    digests,
    memories,
    corrections,
    work,
    lines,
    {
      generate: () => {
        id += 1;
        return `pattern_${id}`;
      },
    },
    { now: () => now, sleep: async () => {} },
    {
      report: (error: unknown) => {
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

const PULL_REQUEST = 'https://github.com/acme/config/pull/7';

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

  it('reads the runs of each station of each line, within its team, once for its newest run and once for each detector with its own read', async () => {
    const reads: [UsageRunsPlace, LatestRunsRead][] = [];

    await detection({ patterns: new Patterns(), runs: {}, reads }).sweep();

    expect(
      reads.map(([place, read]) => [
        place.workspaceId.value,
        place.teamId.value,
        place.stationId.value,
        read.kept,
        read.count,
      ]),
    ).toEqual([
      ['ws_1', 'team_1', 'station_build', 'any', 1],
      ['ws_1', 'team_1', 'station_build', 'priced', 130],
      ['ws_1', 'team_1', 'station_build', 'reads-known', 60],
      ['ws_1', 'team_1', 'station_build', 'context-known', 10],
      ['ws_1', 'team_1', 'station_review', 'any', 1],
      ['ws_1', 'team_1', 'station_review', 'priced', 130],
      ['ws_1', 'team_1', 'station_review', 'reads-known', 60],
      ['ws_1', 'team_1', 'station_review', 'context-known', 10],
      ['ws_1', 'team_1', 'station_build', 'any', 60],
      ['ws_1', 'team_1', 'station_review', 'any', 60],
    ]);
  });

  it('finds both patterns among runs that have no price or whose reads are not known', async () => {
    const patterns = new Patterns();
    const priced = costly().map((each) => ({
      ...each,
      skills: ['grafana'],
      skillsRead: null,
    }));
    const readKnown = Array.from({ length: 34 }, (_, index) => ({
      ...run(0.3, 400 - index - 0.5),
      cost: null,
      skills: ['grafana'],
      skillsRead: [],
    }));
    const runs = [...priced, ...readKnown].sort(
      (a, b) => a.beganAt.getTime() - b.beganAt.getTime(),
    );

    await detection({ patterns, runs: { station_build: runs } }).sweep();

    expect(
      [...patterns.stored.values()].map((each) => [each.key, valueOf(each)]),
    ).toEqual([
      ['usage:cost-outlier:station_build', 0.84],
      ['usage:unused-skill:station_build:grafana', 34],
    ]);
  });

  it('withdraws an unused skill pattern that waits for the team once the newest run no longer has the skill', async () => {
    const patterns = new Patterns();
    const withSkill = cheap().map((each) => ({
      ...each,
      skills: ['grafana'],
      skillsRead: [],
    }));

    await detection({ patterns, runs: { station_build: withSkill } }).sweep();
    const found = itemAt([...patterns.stored.values()], 0);
    expect(found?.state).toBe('surfaced');

    await detection({
      patterns,
      runs: { station_build: [...withSkill, run(0.3, 0)] },
    }).sweep();

    expect(patterns.saved.map((each) => [each.id, each.isWithdrawn])).toEqual([
      [found?.id, true],
    ]);
  });

  it('withdraws an unused skill pattern once the newest run no longer has the skill, even when no later run has its reads known', async () => {
    const patterns = new Patterns();
    const withSkill = cheap().map((each) => ({
      ...each,
      skills: ['grafana'],
      skillsRead: [],
    }));

    await detection({ patterns, runs: { station_build: withSkill } }).sweep();
    const found = itemAt([...patterns.stored.values()], 0);
    expect(found?.state).toBe('surfaced');

    const unknownAfter = Array.from({ length: 5 }, (_, index) => ({
      ...run(0.3, -index - 1),
      skills: [],
      skillsRead: null,
    }));
    await detection({
      patterns,
      runs: { station_build: [...withSkill, ...unknownAfter] },
    }).sweep();

    expect(patterns.stored.size).toBe(0);
  });

  it('withdraws a watched unused skill pattern once the newest run no longer has the skill', async () => {
    const patterns = new Patterns();
    const withSkill = cheap().map((each) => ({
      ...each,
      skills: ['grafana'],
      skillsRead: [],
    }));
    const quiet = { ...LINE, enabled: false };

    await detection({
      patterns,
      runs: { station_build: withSkill },
      line: quiet,
    }).sweep();
    const found = itemAt([...patterns.stored.values()], 0);
    expect(found?.state).toBe('watching');

    await detection({
      patterns,
      runs: { station_build: [...withSkill, run(0.3, 0)] },
      line: quiet,
    }).sweep();

    expect(patterns.stored.size).toBe(0);
  });

  it('reads further after its fix while the first runs it read do not settle it, up to a cap', async () => {
    const patterns = new Patterns();
    const withSkill = cheap().map((each) => ({
      ...each,
      skills: ['grafana'],
      skillsRead: [],
    }));

    await detection({ patterns, runs: { station_build: withSkill } }).sweep();
    const found = itemAt([...patterns.stored.values()], 0);
    if (!found) {
      throw new Error('no unused skill pattern');
    }
    patterns.stored.set(
      found.key,
      found.filed({ kind: 'search' }, NOW).configChangeMerged(MERGED_NOW),
    );
    const stillUnread = (count: number, from: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...run(0.3, -from - index - 1, 'config_new'),
        taskId: TaskId.of('task_same'),
        skills: ['grafana'],
        skillsRead: [],
      }));

    await detection({
      patterns,
      runs: { station_build: withSkill },
      afterFix: [
        ...stillUnread(100, 0),
        { ...run(0.3, -101, 'config_new'), skills: [], skillsRead: [] },
      ],
    }).sweep();

    expect(patterns.stored.get(found.key)?.state).toBe('resolved');

    patterns.stored.set(
      found.key,
      found.filed({ kind: 'search' }, NOW).configChangeMerged(MERGED_NOW),
    );

    await detection({
      patterns,
      runs: { station_build: withSkill },
      afterFix: [
        ...stillUnread(300, 0),
        { ...run(0.3, -301, 'config_new'), skills: [], skillsRead: [] },
      ],
    }).sweep();

    expect(progressOf(patterns.stored.get(found.key))).toEqual({
      runs: 30,
      tasks: null,
      waitingFor: 'another-task',
    });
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
    patterns.stored.set(
      known.key,
      known.filed({ kind: 'search' }, NOW).configChangeMerged(MERGED_NOW),
    );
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
      tasks: null,
      waitingFor: 'runs-on-new-config',
    });

    await detection({
      patterns,
      runs: { station_build: costly() },
      afterFix: onNewConfig,
    }).sweep();
    expect(patterns.stored.get(known.key)?.state).toBe('resolved');
  });

  it('never settles a config change’s fix on the runs of the config it was found on, however long after the merge (R11-P3-50)', async () => {
    const patterns = new Patterns();
    const known = await surfacedAt(patterns);
    patterns.stored.set(
      known.key,
      known.filed({ kind: 'search' }, NOW).configChangeMerged(MERGED_NOW),
    );
    const onSameConfig = Array.from({ length: 10 }, (_, index) =>
      run(0.3, -index - 1),
    );
    const afterReads: RunsAfterRead[] = [];

    for (const days of [13, 14, 30]) {
      await detection({
        patterns,
        runs: { station_build: costly() },
        afterFix: onSameConfig,
        afterReads,
        now: new Date(NOW.getTime() + days * DAY_MS),
      }).sweep();
      expect(patterns.stored.get(known.key)?.state).toBe('fixing');
      expect(progressOf(patterns.stored.get(known.key))).toEqual({
        runs: 0,
        tasks: null,
        waitingFor: 'runs-on-new-config',
      });
    }
    // Each sweep reads whether the change took effect, then the runs that settle it.
    expect(
      afterReads.map((each) => [each.count, each.otherThan, each.after]),
    ).toEqual(
      [13, 14, 30].flatMap(() => [
        [1, 'config_old', NOW],
        [50, 'config_old', NOW],
      ]),
    );
  });

  it('counts the runs of the config it was found on once its config change took effect and was rolled back, after the bound from when it took effect (R11-P3-50)', async () => {
    const patterns = new Patterns();
    const known = await surfacedAt(patterns);
    patterns.stored.set(
      known.key,
      known
        .filed({ kind: 'search' }, NOW)
        .configChangeMerged(MERGED_NOW)
        .changeJudged({
          kind: 'inconclusive',
          confidence: 'low',
          before: null,
          after: null,
          pValue: null,
          at: NOW,
          counts: 'station-outcome',
        }),
    );
    const applied = Array.from({ length: 2 }, (_, index) =>
      run(0.3, -index - 1, 'config_new'),
    );
    const rolledBack = Array.from({ length: 10 }, (_, index) =>
      run(0.84, -index - 10),
    );
    const afterFix = [...applied, ...rolledBack];
    const sweptAfter = async (days: number) => {
      await detection({
        patterns,
        runs: { station_build: costly() },
        afterFix,
        now: new Date(NOW.getTime() + 1 * HOUR_MS + days * 24 * HOUR_MS),
      }).sweep();
      return patterns.stored.get(known.key);
    };

    const waiting = await sweptAfter(13);
    expect(waiting?.state).toBe('fixing');
    expect(progressOf(waiting)).toEqual({
      runs: 2,
      tasks: null,
      waitingFor: 'runs-on-new-config',
    });

    expect((await sweptAfter(14))?.state).toBe('surfaced');
  });

  describe('an unused tool whose search’s config change removed it (R11-P3-50)', () => {
    // As seen live: GitHub's merge time lies weeks before the clock of the control plane, the old config kept running until a person applied the change, and the runs since have no checks tool.
    const MERGED_LONG_AGO = {
      ...MERGED_NOW,
      mergedAt: new Date(NOW.getTime() - 29 * DAY_MS),
    };
    const withChecks = (each: UsageRun): UsageRun => ({
      ...each,
      tools: ['checks'],
      toolsUsed: [],
    });
    const fixing = async (patterns: Patterns): Promise<Pattern> => {
      const found = cheap().map(withChecks);
      await detection({ patterns, runs: { station_build: found } }).sweep();
      const pattern = itemAt([...patterns.stored.values()], 0);
      if (!pattern) {
        throw new Error('no unused tool pattern');
      }
      expect(pattern.key).toBe('usage:unused-skill:station_build:tool:checks');
      const merged = pattern
        .filed({ kind: 'search' }, NOW)
        .configChangeMerged(MERGED_LONG_AGO);
      patterns.stored.set(merged.key, merged);
      return merged;
    };
    // 30 runs on the old config that began after the merge, before the change was applied.
    const beforeApplied = () =>
      Array.from({ length: 30 }, (_, index) =>
        withChecks(run(0.3, 72 - index, 'config_old')),
      );
    const applied = () =>
      Array.from({ length: 12 }, (_, index) =>
        run(0.3, 10 - index * 0.5, 'config_new'),
      );

    it('resolves on the first run of the applied config, and never opens again on the runs from before it took effect', async () => {
      const patterns = new Patterns();
      const known = await fixing(patterns);
      const afterFix = [...beforeApplied(), ...applied()];

      await detection({
        patterns,
        runs: { station_build: afterFix },
        afterFix,
        now: new Date(NOW.getTime() + 12 * HOUR_MS),
      }).sweep();

      const settled = patterns.stored.get(known.key);
      expect(settled?.state).toBe('resolved');
      expect(settled?.searchFix?.pullRequest.value).toBe(PULL_REQUEST);
      expect(settled?.pullEvents().map((each) => each.kind)).not.toContain(
        'pattern.reopened',
      );
    });

    it('waits for runs on a new config while only the old config ran since the merge', async () => {
      const patterns = new Patterns();
      const known = await fixing(patterns);
      const afterFix = beforeApplied();

      await detection({
        patterns,
        runs: { station_build: [...cheap().map(withChecks), ...afterFix] },
        afterFix,
        now: new Date(NOW.getTime() + 12 * HOUR_MS),
      }).sweep();

      expect(patterns.stored.get(known.key)?.state).toBe('fixing');
      expect(progressOf(patterns.stored.get(known.key))).toEqual({
        runs: 0,
        tasks: null,
        waitingFor: 'runs-on-new-config',
      });
    });

    it('cannot open again while the live config no longer has the tool, even over runs of another config that still had it', async () => {
      const patterns = new Patterns();
      const known = await fixing(patterns);
      const inBetween = Array.from({ length: 30 }, (_, index) =>
        withChecks(run(0.3, 40 - index, 'config_in_between')),
      );
      const afterFix = [...inBetween, ...applied()];

      await detection({
        patterns,
        runs: { station_build: afterFix },
        afterFix,
        now: new Date(NOW.getTime() + 12 * HOUR_MS),
      }).sweep();

      expect(patterns.stored.get(known.key)?.state).toBe('resolved');
    });

    it('still opens again when the tool is back on the live config and went unused on 30 runs of it', async () => {
      const patterns = new Patterns();
      const known = await fixing(patterns);
      const backAgain = Array.from({ length: 30 }, (_, index) =>
        withChecks(run(0.3, 40 - index, 'config_back')),
      );

      await detection({
        patterns,
        runs: { station_build: backAgain },
        afterFix: backAgain,
        now: new Date(NOW.getTime() + 12 * HOUR_MS),
      }).sweep();

      expect(patterns.stored.get(known.key)?.state).toBe('surfaced');
    });
  });

  describe('an unused tool whose config change Spotlight saw the station take (R11-P1-73)', () => {
    // As seen live: #954, based on 81b674, removed the tool checks and proposed fe5dc0. GitHub's merge time lies weeks before the control plane's clock, so it bounds nothing; the station took fe5dc0 50 hours ago on Spotlight's clock.
    const BASED_ON = '81b674';
    const FIX = 'fe5dc0';
    const LIVE_SINCE = new Date(NOW.getTime() - 50 * HOUR_MS);
    const MERGED_FIX = {
      ...MERGED_NOW,
      mergedAt: new Date(NOW.getTime() - 29 * DAY_MS),
      basedOn: BASED_ON,
      fingerprint: FIX,
      liveSince: LIVE_SINCE,
    };
    const withChecks = (each: UsageRun): UsageRun => ({
      ...each,
      tools: ['checks'],
      toolsUsed: [],
    });
    const onConfig = (
      config: string,
      count: number,
      hoursAgo: number,
      change: (each: UsageRun) => UsageRun = withChecks,
    ) =>
      Array.from({ length: count }, (_, index) =>
        change(run(0.3, hoursAgo - index, config)),
      );
    // Runs from before the station took the fix, all after GitHub's merge time.
    const beforeFix = () => [
      ...onConfig('2857c1', 30, 120),
      ...onConfig('ec5dc1', 20, 80),
    ];
    const fixing = async (patterns: Patterns): Promise<Pattern> => {
      const found = cheap().map(withChecks);
      await detection({ patterns, runs: { station_build: found } }).sweep();
      const pattern = itemAt([...patterns.stored.values()], 0);
      if (!pattern) {
        throw new Error('no unused tool pattern');
      }
      const merged = pattern
        .filed({ kind: 'search' }, NOW)
        .configChangeMerged(MERGED_FIX);
      patterns.stored.set(merged.key, merged);
      return merged;
    };
    const swept = async (
      afterFix: readonly UsageRun[],
      reads?: RunsAfterRead[],
    ) => {
      const patterns = new Patterns();
      const known = await fixing(patterns);

      await detection({
        patterns,
        runs: { station_build: [...afterFix] },
        afterFix: [...afterFix],
        ...(reads ? { afterReads: reads } : {}),
        now: NOW,
      }).sweep();

      return patterns.stored.get(known.key);
    };

    it('waits, never fails, while no run began since the station took the fix, however many older runs still had the tool', async () => {
      const reads: RunsAfterRead[] = [];
      const settled = await swept(beforeFix(), reads);

      expect(settled?.state).toBe('fixing');
      expect(progressOf(settled)).toEqual({
        runs: 0,
        tasks: null,
        waitingFor: 'runs-on-new-config',
      });
      expect(settled?.pullEvents().map((each) => each.kind)).not.toContain(
        'pattern.reopened',
      );
      // Bound on Spotlight's own clock, leaving out the config the fix replaced.
      expect(
        reads.map((each) => [each.after, each.notOn, each.otherThan]),
      ).toEqual([
        [LIVE_SINCE, BASED_ON, null],
        [LIVE_SINCE, BASED_ON, null],
      ]);
    });

    it('never counts runs on the fix’s config from before the station took it, as on an identical earlier config', async () => {
      const settled = await swept([...beforeFix(), ...onConfig(FIX, 20, 70)]);

      expect(settled?.state).toBe('fixing');
      expect(progressOf(settled)?.runs).toBe(0);
    });

    it('resolves once runs on the fix’s config no longer have the tool', async () => {
      const settled = await swept([
        ...beforeFix(),
        ...onConfig(FIX, 30, 40, (each) => each),
      ]);

      expect(settled?.state).toBe('resolved');
    });

    it('still opens again when the fix’s own config kept the tool and 30 of its runs never ran it', async () => {
      const reopened = await swept([...beforeFix(), ...onConfig(FIX, 30, 40)]);

      expect(reopened?.state).toBe('surfaced');
      expect(
        reopened?.evidence.source === 'usage'
          ? reopened.evidence.finding.agentFingerprint
          : null,
      ).toBe(FIX);
    });

    it('resolves on a later config that replaced the fix before any run, when it lacks the tool', async () => {
      const settled = await swept([
        ...beforeFix(),
        ...onConfig('f2', 30, 40, (each) => each),
      ]);

      expect(settled?.state).toBe('resolved');
    });

    it('opens again on a later config that replaced the fix before any run, when it has the tool and 30 runs never ran it', async () => {
      const reopened = await swept([...beforeFix(), ...onConfig('f2', 30, 40)]);

      expect(reopened?.state).toBe('surfaced');
    });

    it('never counts runs on the config the fix replaced, even after the station took it', async () => {
      const settled = await swept([
        ...beforeFix(),
        ...onConfig(BASED_ON, 30, 40),
      ]);

      expect(settled?.state).toBe('fixing');
      expect(progressOf(settled)?.runs).toBe(0);
    });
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
      patterns.stored.set(
        known.key,
        known.filed({ kind: 'search' }, NOW).configChangeMerged(MERGED_NOW),
      );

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
      tasks: null,
      waitingFor: 'another-task',
    });
  });

  it('adds a pattern for each unused skill, and settles one while it still measures the other', async () => {
    const patterns = new Patterns();
    const withSkills = (each: UsageRun): UsageRun => ({
      ...each,
      skills: ['grafana', 'our-migrations'],
      skillsRead: [],
    });
    const runs = cheap().map(withSkills);

    await detection({ patterns, runs: { station_build: runs } }).sweep();

    expect([...patterns.stored.keys()]).toEqual([
      'usage:unused-skill:station_build:grafana',
      'usage:unused-skill:station_build:our-migrations',
    ]);

    const grafana = patterns.stored.get(
      'usage:unused-skill:station_build:grafana',
    );
    if (!grafana) {
      throw new Error('no pattern for grafana');
    }
    patterns.stored.set(
      grafana.key,
      grafana.filed({ kind: 'search' }, NOW).configChangeMerged(MERGED_NOW),
    );
    const withoutGrafana = Array.from({ length: 2 }, (_, index) => ({
      ...run(0.3, -index - 1, 'config_new'),
      skills: ['our-migrations'],
      skillsRead: [],
    }));

    await detection({
      patterns,
      runs: { station_build: [...runs, ...withoutGrafana] },
      afterFix: withoutGrafana,
    }).sweep();

    expect(patterns.stored.get(grafana.key)?.state).toBe('resolved');
    expect(
      valueOf(
        patterns.stored.get('usage:unused-skill:station_build:our-migrations'),
      ),
    ).toBe(42);
  });

  it('re-reads the patterns and applies the station again when another writer saved one first', async () => {
    const patterns = new Patterns();
    const known = await surfacedAt(patterns);
    const reported: unknown[] = [];
    const costlier = [
      ...costly().slice(0, 30),
      ...Array.from({ length: 10 }, (_, index) => run(1.5, 10 - index)),
    ];

    patterns.conflicts = 1;
    await detection({
      patterns,
      runs: { station_build: costlier, station_review: costly() },
      reported,
    }).sweep();

    expect(reported).toEqual([]);
    expect(valueOf(patterns.stored.get(known.key))).not.toBe(valueOf(known));
    expect(patterns.stored.has('usage:cost-outlier:station_review')).toBe(true);
  });

  it('fails the look at the line, rather than dropping the change, when the conflict outlasts its re-reads', async () => {
    const patterns = new Patterns();
    const known = await surfacedAt(patterns);
    const costlier = [
      ...costly().slice(0, 30),
      ...Array.from({ length: 10 }, (_, index) => run(1.5, 10 - index)),
    ];

    patterns.failing = new PatternVersionConflictError();

    await expect(
      detection({
        patterns,
        runs: { station_build: costlier },
      }).sweep(),
    ).rejects.toBeInstanceOf(PatternVersionConflictError);
    expect(patterns.stored.get(known.key)).toBe(known);
  });

  it('reports any other failure and goes on with the next station', async () => {
    const patterns = new Patterns();
    const known = await surfacedAt(patterns);
    const reported: unknown[] = [];
    const costlier = [
      ...costly().slice(0, 30),
      ...Array.from({ length: 10 }, (_, index) => run(1.5, 10 - index)),
    ];

    patterns.failing = new Error('the database is down');
    await detection({
      patterns,
      runs: { station_build: costlier, station_review: costly() },
      reported,
    }).sweep();

    expect(reported).toEqual([patterns.failing]);
    expect(valueOf(patterns.stored.get(known.key))).toBe(0.84);
    expect(patterns.stored.has('usage:cost-outlier:station_review')).toBe(true);
  });

  it('withdraws every pattern of a line whose station is no longer on it, whatever its state', async () => {
    const patterns = new Patterns();
    const known = await surfacedAt(patterns);
    const resolved = known
      .filed({ kind: 'search' }, NOW)
      .configChangeMerged(MERGED_NOW)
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

const DAY_MS = 24 * HOUR_MS;

const failedCheck = (input: {
  task: string;
  hoursAgo: number;
  command?: string;
}): FailedCheck => {
  made += 1;
  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(input.task),
    beganAt: new Date(NOW.getTime() - input.hoursAgo * HOUR_MS),
    repository: 'acme/api',
    command: input.command ?? 'npm test',
    output: 'FAIL src/settings.spec.ts',
  };
};

const failingOn = (
  tasks: readonly string[],
  hoursAgo: (index: number) => number,
  command?: string,
): FailedCheck[] =>
  tasks.map((task, index) =>
    failedCheck({ task, hoursAgo: hoursAgo(index), command }),
  );

const checkPatterns = (patterns: Patterns): Pattern[] =>
  [...patterns.stored.values()].filter(
    (each) =>
      each.evidence.source === 'usage' &&
      each.evidence.detector === 'checks-after-hand-over',
  );

let handedOff = 0;

const handOffRun = (
  task: string,
  station: StationId,
  at: number,
  change: Partial<HandOffRun> = {},
): HandOffRun => {
  handedOff += 1;
  return {
    runId: RunId.of(`handoff_${String(handedOff).padStart(4, '0')}`),
    taskId: TaskId.of(task),
    stationId: station,
    beganAt: new Date(at),
    passed: null,
    sentBackAt: null,
    // Insights' station-success rule finds the handed-on work came back.
    cameBack: true,
    ...change,
  };
};

const bounced = (task: string, at: number): HandOffRun[] => [
  handOffRun(task, BUILD.id, at, {
    passed: { to: REVIEW.id, at: new Date(at + HOUR_MS) },
  }),
  handOffRun(task, REVIEW.id, at + 2 * HOUR_MS, {
    sentBackAt: new Date(at + 3 * HOUR_MS),
  }),
  handOffRun(task, BUILD.id, at + 4 * HOUR_MS),
];

const bouncedOn = (tasks: number, at: number): HandOffRun[] =>
  Array.from({ length: tasks }, (_, index) =>
    bounced(`bounce_${index}`, at + index * HOUR_MS),
  ).flat();

const sentBack = (
  run: HandOffRun,
  text: string,
  source: 'sent-back' | 'message' = 'sent-back',
) =>
  Correction.noted({
    id: CorrectionId.of(`corr_${run.runId.value}_${source}`),
    workspaceId: LINE.workspaceId,
    teamId: LINE.teamId,
    lineId: LINE.id,
    stationId: run.stationId,
    taskId: run.taskId,
    runId: run.runId,
    source,
    key: `note:${run.runId.value}:${source}`,
    text,
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: 1,
    author: null,
    at: run.beganAt,
  });

const handoverNote = (run: HandOffRun, text: string): HandoverNote => ({
  runId: run.runId,
  position: 1,
  text,
  at: run.beganAt,
});

const HAND_OFF_KEY = 'usage:hand-off-bounce:station_build:station_review';

describe('detecting hand-off bounces', () => {
  it('adds a pattern for a pair whose next station passes work back itself, with its hand-over notes as quotes', async () => {
    const patterns = new Patterns();
    const at = NOW.getTime() - 3 * DAY_MS;
    const handOffs = [0, 1, 2].flatMap((index) => [
      handOffRun(`passed_${index}`, BUILD.id, at + index * HOUR_MS, {
        passed: { to: REVIEW.id, at: new Date(at + (index + 1) * HOUR_MS) },
      }),
      handOffRun(`passed_${index}`, REVIEW.id, at + (index + 2) * HOUR_MS, {
        passed: { to: BUILD.id, at: new Date(at + (index + 3) * HOUR_MS) },
      }),
    ]);
    const [, passedBack, other] = handOffs;

    await detection({
      patterns,
      runs: {},
      handOffs,
      handoverNotes: [
        handoverNote(passedBack, 'The migration test times out.'),
        handoverNote(other, 'Not passed back by Review.'),
      ],
    }).sweep();

    const pattern = patterns.stored.get(HAND_OFF_KEY);
    expect(pattern?.state).toBe('fixing');
    expect(pattern?.route).toEqual({ kind: 'team' });
    expect(
      pattern?.evidence.source === 'usage'
        ? pattern.evidence.finding.examples.map((each) => each.note)
        : [],
    ).toEqual([
      '“The migration test times out.”',
      'Sent back with no reason given',
      'Sent back with no reason given',
    ]);
  });

  it('adds a pattern for a pair of stations that bounces on 3 tasks, with the send-back reasons as quotes', async () => {
    const patterns = new Patterns();
    const handOffs = bouncedOn(3, NOW.getTime() - 3 * DAY_MS);
    const [, sent] = handOffs;
    const handOffReads: (SentBackRead | TaskRunsRead)[] = [];

    await detection({
      patterns,
      runs: {},
      handOffs,
      handOffReads,
      corrections: [
        sentBack(sent, 'The migration is missing.'),
        sentBack(sent, 'Just a message.', 'message'),
      ],
      handoverNotes: [handoverNote(handOffs[4], 'Looks good to me.')],
    }).sweep();

    const pattern = patterns.stored.get(HAND_OFF_KEY);
    expect(pattern?.state).toBe('fixing');
    expect(pattern?.route).toEqual({ kind: 'team' });
    expect(pattern?.type).toBe('process');
    expect(
      pattern?.evidence.source === 'usage'
        ? pattern.evidence.finding.examples.map((each) => each.note)
        : [],
    ).toEqual([
      '“The migration is missing.”',
      'Sent back with no reason given',
      'Sent back with no reason given',
    ]);
    const window = { from: new Date(NOW.getTime() - 14 * DAY_MS), until: NOW };
    expect(handOffReads).toEqual([
      { stationId: BUILD.id, ...window, cap: 1_000 },
      { taskIds: [], cap: 5_000 },
      { stationId: REVIEW.id, ...window, cap: 1_000 },
      {
        taskIds: ['bounce_0', 'bounce_1', 'bounce_2'].map((each) =>
          TaskId.of(each),
        ),
        cap: 5_000,
      },
    ]);
  });

  it('changes nothing when it sweeps the same runs again', async () => {
    const patterns = new Patterns();
    const handOffs = bouncedOn(3, NOW.getTime() - 3 * DAY_MS);

    await detection({ patterns, runs: {}, handOffs }).sweep();
    const [first] = patterns.stored.values();
    first.pullEvents();
    await detection({ patterns, runs: {}, handOffs }).sweep();

    expect(patterns.saved).toEqual([]);
    expect(patterns.stored.get(HAND_OFF_KEY)).toBe(first);
  });

  it('settles a pattern by the bounces in the 14 days after it surfaced', async () => {
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      handOffs: bouncedOn(3, NOW.getTime() - 3 * DAY_MS),
    }).sweep();
    const fixing = patterns.stored.get(HAND_OFF_KEY);
    expect(fixing?.state).toBe('fixing');
    expect(fixing?.fixingSince).toEqual(NOW);
    const afterFix = bouncedOn(1, NOW.getTime() + HOUR_MS);
    const handOffReads: (SentBackRead | TaskRunsRead)[] = [];

    await detection({
      patterns,
      runs: {},
      handOffs: afterFix,
      handOffReads,
      now: new Date(NOW.getTime() + DAY_MS),
    }).sweep();

    expect(handOffReads[0]).toEqual({
      stationId: REVIEW.id,
      from: NOW,
      until: new Date(NOW.getTime() + DAY_MS),
      cap: 1_000,
    });
    expect(handOffReads[2]).toEqual({
      stationId: BUILD.id,
      from: new Date(NOW.getTime() - 13 * DAY_MS),
      until: new Date(NOW.getTime() + DAY_MS),
      cap: 1_000,
    });
    expect(progressOf(patterns.stored.get(HAND_OFF_KEY))).toEqual({
      runs: 1,
      tasks: 1,
      waitingFor: 'window-end',
    });

    await detection({
      patterns,
      runs: {},
      handOffs: afterFix,
      now: new Date(NOW.getTime() + 14 * DAY_MS),
    }).sweep();

    expect(patterns.stored.get(HAND_OFF_KEY)?.state).toBe('resolved');
  });

  it('opens a pattern again when it bounces on 3 tasks after it surfaced', async () => {
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      handOffs: bouncedOn(3, NOW.getTime() - 3 * DAY_MS),
    }).sweep();
    const fixing = patterns.stored.get(HAND_OFF_KEY);
    expect(fixing?.state).toBe('fixing');
    expect(fixing?.fixingSince).toEqual(NOW);

    await detection({
      patterns,
      runs: {},
      handOffs: bouncedOn(3, NOW.getTime() + HOUR_MS),
      now: new Date(NOW.getTime() + 2 * DAY_MS),
    }).sweep();

    const reopened = patterns.stored.get(HAND_OFF_KEY);
    expect(reopened?.state).toBe('fixing');
    expect(reopened?.fixingSince).toEqual(new Date(NOW.getTime() + 2 * DAY_MS));
    expect(reopened?.pullEvents().map((each) => each.kind)).toContain(
      'pattern.reopened',
    );
  });

  it('neither adds nor measures a pair on a read cut short, and measures the other pairs', async () => {
    const at = NOW.getTime() - 3 * DAY_MS;
    const back = (task: string) => [
      handOffRun(task, REVIEW.id, at, {
        passed: { to: BUILD.id, at: new Date(at + HOUR_MS) },
      }),
      handOffRun(task, BUILD.id, at + 2 * HOUR_MS, {
        sentBackAt: new Date(at + 3 * HOUR_MS),
      }),
      handOffRun(task, REVIEW.id, at + 4 * HOUR_MS),
    ];
    const handOffs = [
      ...bouncedOn(3, at),
      ...back('back_a'),
      ...back('back_b'),
      ...back('back_c'),
    ];

    for (const read of ['sent-back', 'task-runs'] as const) {
      const patterns = new Patterns();
      await detection({
        patterns,
        runs: {},
        handOffs,
        handOffsCut: { at: REVIEW.id, read },
      }).sweep();

      expect([...patterns.stored.keys()]).toEqual([
        'usage:hand-off-bounce:station_review:station_build',
      ]);
    }

    const patterns = new Patterns();
    await detection({ patterns, runs: {}, handOffs }).sweep();
    patterns.saved.length = 0;

    await detection({
      patterns,
      runs: {},
      handOffs: back('back_d'),
      handOffsCut: { at: REVIEW.id, read: 'sent-back' },
      now: new Date(NOW.getTime() + DAY_MS),
    }).sweep();

    expect(patterns.saved).toEqual([]);
    expect(patterns.stored.get(HAND_OFF_KEY)?.state).toBe('fixing');
  });

  it('reports each read cut short, naming the line, the detector and the cap', async () => {
    const reported: unknown[] = [];

    await detection({
      patterns: new Patterns(),
      runs: {},
      handOffs: bouncedOn(3, NOW.getTime() - 3 * DAY_MS),
      handOffsCut: { at: REVIEW.id, read: 'task-runs' },
      reported,
    }).sweep();

    expect(reported).toEqual([
      new UsageReadCutError({
        detector: 'hand-off-bounce',
        lineId: 'line_1',
        stationId: 'station_review',
        cap: { most: 5_000, of: 'runs' },
      }),
    ]);
    expect(String(reported[0])).toContain(
      'hand-off-bounce read of line line_1 at station station_review reached its cap of 5000 runs',
    );
  });

  it('keeps a fixing pattern waiting on a read cut short, and withdraws it once its window ends', async () => {
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      handOffs: bouncedOn(3, NOW.getTime() - 3 * DAY_MS),
    }).sweep();
    const fixing = patterns.stored.get(HAND_OFF_KEY);
    expect(fixing?.state).toBe('fixing');
    expect(fixing?.fixingSince).toEqual(NOW);
    const cutAt = (now: Date) =>
      detection({
        patterns,
        runs: {},
        handOffs: bouncedOn(3, NOW.getTime() + HOUR_MS),
        handOffsCut: { at: REVIEW.id, read: 'task-runs' },
        now,
      }).sweep();

    await cutAt(new Date(NOW.getTime() + 2 * DAY_MS));

    expect(patterns.stored.get(HAND_OFF_KEY)).toBe(fixing);

    await cutAt(new Date(NOW.getTime() + 14 * DAY_MS));

    expect(patterns.stored.has(HAND_OFF_KEY)).toBe(false);
  });

  it('withdraws a hand-off pattern once the station it hands off to leaves the line', async () => {
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      handOffs: bouncedOn(3, NOW.getTime() - 3 * DAY_MS),
    }).sweep();

    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
    }).sweep();

    expect(patterns.stored.has(HAND_OFF_KEY)).toBe(false);
    expect(patterns.saved.map((each) => each.isWithdrawn)).toEqual([true]);
  });
});

describe('detecting checks that fail after hand-over', () => {
  const three = (hoursAgo = (index: number) => 10 + index) =>
    failingOn(['task_a', 'task_b', 'task_c'], hoursAgo);

  it('adds one codebase pattern per failing check of a station', async () => {
    const patterns = new Patterns();

    await detection({
      patterns,
      runs: {},
      failed: {
        station_build: [
          ...three(),
          ...failingOn(
            ['task_a', 'task_b', 'task_c'],
            (i) => 20 + i,
            'npm run lint',
          ),
          ...failingOn(['task_a', 'task_b'], (i) => 30 + i, 'npm run build'),
        ],
      },
    }).sweep();

    const found = checkPatterns(patterns);
    expect(found.map((each) => [each.type, each.state])).toEqual([
      ['codebase', 'surfaced'],
      ['codebase', 'surfaced'],
    ]);
    expect(found.map((each) => each.summary).sort()).toEqual([
      'Implementation hands over work that fails npm run lint in acme/api, on 3 tasks in 14 days',
      'Implementation hands over work that fails npm test in acme/api, on 3 tasks in 14 days',
    ]);
  });

  it('reads the failures of each station once, back to its oldest fix, and names tasks by title', async () => {
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      failed: { station_build: three() },
    }).sweep();
    const [found] = checkPatterns(patterns);
    const fixedAt = new Date(NOW.getTime() - 20 * DAY_MS);
    patterns.stored.set(
      found.key,
      found
        .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, fixedAt)
        .merged(fixedAt),
    );
    const checkReads: { after: Date; until: Date }[] = [];

    await detection({
      patterns,
      runs: {},
      failed: { station_build: three() },
      checkReads,
    }).sweep();

    expect(checkReads).toEqual([
      { after: fixedAt, until: NOW },
      { after: new Date(NOW.getTime() - 14 * DAY_MS), until: NOW },
    ]);
    const [other] = checkPatterns(patterns).filter(
      (each) => each.key !== found.key,
    );
    expect(other).toBeUndefined();
    expect(
      found.evidence.source === 'usage'
        ? found.evidence.finding.shownFacts
        : [],
    ).toContainEqual({
      label: 'Tasks',
      value: 'Title of task_a, Title of task_b, Title of task_c',
    });
  });

  it('adds a station pattern when the station prompt tells the agents not to run the check (DOP-27)', async () => {
    const patterns = new Patterns();

    await detection({
      patterns,
      runs: {},
      line: {
        ...LINE,
        stations: [
          {
            ...BUILD,
            prompt: 'Do not run the station check before you hand over.',
          },
        ],
      },
      failed: { station_build: three() },
    }).sweep();

    expect(checkPatterns(patterns).map((each) => each.type)).toEqual([
      'station',
    ]);
  });

  it('reports a checks read cut at its cap, naming the line, the station and the cap', async () => {
    const reported: unknown[] = [];

    await detection({
      patterns: new Patterns(),
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      checksCut: true,
      reported,
    }).sweep();

    expect(reported).toEqual([
      new UsageReadCutError({
        detector: 'checks-after-hand-over',
        lineId: 'line_1',
        stationId: 'station_build',
        cap: { most: 100, of: 'failures of one check' },
      }),
    ]);
    expect(String(reported[0])).toContain(
      'checks-after-hand-over read of line line_1 at station station_build reached its cap of 100 failures of one check, so it measures nothing there',
    );
  });

  it('adds and measures nothing on a read cut at its cap, and a fixed pattern waits, then cannot be compared', async () => {
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      failed: { station_build: three() },
      checksCut: true,
    }).sweep();
    expect(checkPatterns(patterns)).toEqual([]);

    await detection({
      patterns,
      runs: {},
      failed: { station_build: three() },
    }).sweep();
    const [found] = checkPatterns(patterns);
    await detection({
      patterns,
      runs: {},
      checksCut: true,
    }).sweep();
    expect(patterns.stored.get(found.key)).toBe(found);

    patterns.stored.set(
      found.key,
      found
        .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, NOW)
        .merged(NOW),
    );
    const fixing = patterns.stored.get(found.key);
    await detection({
      patterns,
      runs: {},
      checksCut: true,
      now: new Date(NOW.getTime() + 5 * DAY_MS),
    }).sweep();
    expect(patterns.stored.get(found.key)).toBe(fixing);

    await detection({
      patterns,
      runs: {},
      checksCut: true,
      now: new Date(NOW.getTime() + 14 * DAY_MS),
    }).sweep();
    expect(patterns.stored.has(found.key)).toBe(false);
  });

  it('changes nothing when it sweeps the same failures again', async () => {
    const patterns = new Patterns();
    const failed = { station_build: three() };

    await detection({ patterns, runs: {}, failed }).sweep();
    const [found] = checkPatterns(patterns);
    const events = found.pullEvents().length;
    await detection({ patterns, runs: {}, failed }).sweep();

    expect(events).toBe(1);
    expect(patterns.saved).toEqual([]);
    expect(checkPatterns(patterns)).toEqual([found]);
  });

  it('waits the days after the fix, counting the failing runs since, then settles', async () => {
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      failed: { station_build: three() },
    }).sweep();
    const [found] = checkPatterns(patterns);
    const fixedAt = NOW;
    patterns.stored.set(
      found.key,
      found
        .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, fixedAt)
        .merged(fixedAt),
    );
    const later = (days: number) => new Date(fixedAt.getTime() + days * DAY_MS);
    const afterFix = [
      ...three(),
      ...failingOn(['task_d', 'task_e'], (index) => -24 * (index + 1)),
    ];

    await detection({
      patterns,
      runs: {},
      failed: { station_build: afterFix },
      now: later(5),
    }).sweep();
    expect(progressOf(patterns.stored.get(found.key))).toEqual({
      runs: 2,
      tasks: 2,
      waitingFor: 'window-end',
    });

    await detection({
      patterns,
      runs: {},
      failed: { station_build: afterFix },
      now: later(14),
    }).sweep();
    expect(patterns.stored.get(found.key)?.state).toBe('resolved');
  });

  it('opens again once the check fails on 3 tasks after the fix, before the days are up', async () => {
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      failed: { station_build: three() },
    }).sweep();
    const [found] = checkPatterns(patterns);
    patterns.stored.set(
      found.key,
      found
        .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, NOW)
        .merged(NOW),
    );

    await detection({
      patterns,
      runs: {},
      failed: {
        station_build: [
          ...three(),
          ...failingOn(['task_d', 'task_e', 'task_f'], (i) => -24 * (i + 1)),
        ],
      },
      now: new Date(NOW.getTime() + 4 * DAY_MS),
    }).sweep();

    const reopened = patterns.stored.get(found.key);
    expect(reopened?.state).toBe('surfaced');
    expect(reopened?.summary).toBe(
      'Implementation hands over work that fails npm test in acme/api, on 3 tasks since the fix',
    );
  });
});

const failedCallsOn = (
  tasks: readonly string[],
  hoursAgo: (index: number) => number,
  errorKind = 'Error: Cannot find module "…"',
): FailedToolCall[] =>
  tasks.map((task, index) => {
    made += 1;
    const beganAt = new Date(NOW.getTime() - hoursAgo(index) * HOUR_MS);

    return {
      runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
      taskId: TaskId.of(task),
      beganAt,
      tool: 'Bash',
      command: 'npm test',
      errorKind,
      errorLine: errorKind.replace('"…"', '"vitest"'),
      calls: 1,
      output: 'Error: Cannot find module "vitest"',
      stepsAfter: 12,
      costAfter: { amount: 0.05, currency: 'USD' },
    };
  });

const toolCallPatterns = (patterns: Patterns): Pattern[] =>
  [...patterns.stored.values()].filter(
    (each) =>
      each.evidence.source === 'usage' &&
      each.evidence.detector === 'failing-tool-call',
  );

describe('detecting failing tool calls', () => {
  const three = (hoursAgo = (index: number) => 10 + index) =>
    failedCallsOn(['task_a', 'task_b', 'task_c'], hoursAgo);

  it('adds one codebase pattern per failing call and error kind of a station, reading each station once back 14 days', async () => {
    const patterns = new Patterns();
    const digestReads: UsageDigestsRead[] = [];

    await detection({
      patterns,
      runs: {},
      toolFailures: {
        station_build: [
          ...three(),
          ...failedCallsOn(
            ['task_a', 'task_b', 'task_c'],
            (i) => 20 + i,
            'Timed out',
          ),
          ...failedCallsOn(['task_a', 'task_b'], (i) => 30 + i, 'Killed'),
        ],
      },
      digestReads,
    }).sweep();

    const found = toolCallPatterns(patterns);
    expect(found.map((each) => [each.type, each.state])).toEqual([
      ['codebase', 'surfaced'],
      ['codebase', 'surfaced'],
    ]);
    expect(found.map((each) => each.summary).sort()).toEqual([
      'Implementation runs fail npm test on 3 tasks in 14 days: Error: Cannot find module "vitest"',
      'Implementation runs fail npm test on 3 tasks in 14 days: Timed out',
    ]);
    expect(digestReads).toEqual([
      { after: new Date(NOW.getTime() - 14 * DAY_MS), until: NOW, runs: 2_000 },
      { after: new Date(NOW.getTime() - 14 * DAY_MS), until: NOW, runs: 2_000 },
    ]);
  });

  it('changes nothing when it sweeps the same failures again', async () => {
    const patterns = new Patterns();
    const toolFailures = { station_build: three() };

    await detection({ patterns, runs: {}, toolFailures }).sweep();
    const [found] = toolCallPatterns(patterns);
    const events = found.pullEvents().length;
    await detection({ patterns, runs: {}, toolFailures }).sweep();

    expect(events).toBe(1);
    expect(patterns.saved).toEqual([]);
    expect(toolCallPatterns(patterns)).toEqual([found]);
  });

  it('reports a read cut at its cap and measures nothing, and a fixed pattern waits, then cannot be compared', async () => {
    const reported: unknown[] = [];
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      toolFailures: { station_build: three() },
      digestsCut: true,
      reported,
    }).sweep();

    expect(toolCallPatterns(patterns)).toEqual([]);
    expect(reported).toEqual(
      (
        [
          'failing-tool-call',
          'retry-loop',
          'slow-setup',
          'rediscovery',
          'wasted-order',
        ] as const
      ).map(
        (detector) =>
          new UsageReadCutError({
            detector,
            lineId: 'line_1',
            stationId: 'station_build',
            cap: { most: 2_000, of: 'runs' },
          }),
      ),
    );

    await detection({
      patterns,
      runs: {},
      toolFailures: { station_build: three() },
    }).sweep();
    const [found] = toolCallPatterns(patterns);
    patterns.stored.set(
      found.key,
      found
        .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, NOW)
        .merged(NOW),
    );
    const fixing = patterns.stored.get(found.key);
    await detection({
      patterns,
      runs: {},
      digestsCut: true,
      now: new Date(NOW.getTime() + 5 * DAY_MS),
    }).sweep();
    expect(patterns.stored.get(found.key)).toBe(fixing);

    await detection({
      patterns,
      runs: {},
      digestsCut: true,
      now: new Date(NOW.getTime() + 14 * DAY_MS),
    }).sweep();
    expect(patterns.stored.has(found.key)).toBe(false);
  });

  it('keeps reading failing tool calls and loops in full when a slow-setup pattern fixing far back cuts the one read of the station', async () => {
    const reported: unknown[] = [];
    const patterns = new Patterns();
    const fixedAt = new Date(NOW.getTime() - 25 * DAY_MS);
    const setupRuns = {
      station_build: Array.from({ length: 12 }, (_, index) => ({
        runId: RunId.of(`run_setup_${index}`),
        taskId: TaskId.of(`task_setup_${index % 3}`),
        beganAt: new Date(fixedAt.getTime() - (index + 1) * HOUR_MS),
      })),
    };
    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      setupRuns,
      now: fixedAt,
    }).sweep();
    const slow = [...patterns.stored.values()].find(
      (each) =>
        each.evidence.source === 'usage' &&
        each.evidence.detector === 'slow-setup',
    );
    if (!slow) {
      throw new Error('no slow-setup pattern');
    }
    patterns.stored.set(
      slow.key,
      slow
        .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, fixedAt)
        .merged(fixedAt),
    );
    const digestReads: UsageDigestsRead[] = [];

    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      toolFailures: { station_build: three() },
      toolLoops: {
        station_build: loopsOn(['task_a', 'task_b', 'task_c'], (i) => 40 + i),
      },
      digestsCut: new Date(NOW.getTime() - 20 * DAY_MS),
      digestReads,
      reported,
    }).sweep();

    expect(digestReads.map((each) => each.after)).toEqual([fixedAt]);
    expect(toolCallPatterns(patterns).map((each) => each.state)).toEqual([
      'surfaced',
    ]);
    expect(loopPatterns(patterns).map((each) => each.state)).toEqual([
      'surfaced',
    ]);
    expect(reported).toEqual([
      new UsageReadCutError({
        detector: 'slow-setup',
        lineId: 'line_1',
        stationId: 'station_build',
        cap: { most: 2_000, of: 'runs' },
      }),
    ]);
  });

  it('measures nothing at a station with a run attempt not yet digested, and reports nothing, since the digests catch up', async () => {
    const reported: unknown[] = [];
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      toolFailures: { station_build: three() },
      digestsCut: 'runs without a digest',
      reported,
    }).sweep();

    expect(toolCallPatterns(patterns)).toEqual([]);
    expect(reported).toEqual([]);
  });

  it('reports a station where more than a quarter of the run attempts of its 14 days could not be read, with the share, and measures nothing there', async () => {
    const reported: unknown[] = [];
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      toolFailures: { station_build: three() },
      digestsUnread: 2,
      reported,
    }).sweep();

    expect(toolCallPatterns(patterns)).toEqual([]);
    expect(reported).toEqual(
      (['failing-tool-call', 'retry-loop'] as const).map(
        (detector) =>
          new UsageReadUnreadError({
            detector,
            lineId: 'line_1',
            stationId: 'station_build',
            counts: { attempts: 5, unread: 2 },
            mostUnread: 0.25,
          }),
      ),
    );
    expect(String(reported[0])).toContain(
      'could not read 2 of 5 run attempts (40%), more than the 25% it allows',
    );
  });

  it('reads back to its fix, waits the days after it, then settles or opens again on 3 tasks', async () => {
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      toolFailures: { station_build: three() },
    }).sweep();
    const [found] = toolCallPatterns(patterns);
    const fixedAt = new Date(NOW.getTime() - 20 * DAY_MS);
    const fixing = found
      .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, fixedAt)
      .merged(fixedAt);
    const later = (days: number) => new Date(NOW.getTime() + days * DAY_MS);
    const afterFix = (tasks: readonly string[]) =>
      failedCallsOn(tasks, (index) => -24 * (index + 1));
    const digestReads: UsageDigestsRead[] = [];

    patterns.stored.set(found.key, fixing);
    await detection({
      patterns,
      runs: {},
      toolFailures: { station_build: three() },
      digestReads,
      line: { ...LINE, stations: [BUILD] },
    }).sweep();
    expect(digestReads[0]?.after).toEqual(fixedAt);
    expect(patterns.stored.get(found.key)?.state).toBe('resolved');

    const fixedNow = found
      .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, NOW)
      .merged(NOW);
    patterns.stored.set(found.key, fixedNow);
    await detection({
      patterns,
      runs: {},
      toolFailures: {
        station_build: [...three(), ...afterFix(['task_d', 'task_e'])],
      },
      now: later(5),
    }).sweep();
    expect(progressOf(patterns.stored.get(found.key))).toEqual({
      runs: 2,
      tasks: 2,
      waitingFor: 'window-end',
    });

    await detection({
      patterns,
      runs: {},
      toolFailures: {
        station_build: [
          ...three(),
          ...afterFix(['task_d', 'task_e', 'task_f']),
        ],
      },
      now: later(5),
    }).sweep();
    expect(patterns.stored.get(found.key)?.state).toBe('surfaced');
  });
});

const MEMORY: UsageMemory = {
  id: 'memory_pnpm',
  key: 'delivery/implementation/pnpm-in-web',
  body: 'Use pnpm, not npm.',
  standing: true,
  standingSince: new Date(NOW.getTime() - 1000 * HOUR_MS),
};

const MEMORY_KEY = 'usage:ineffective-memory:station_build:memory_pnpm';

const withMemory = (
  each: UsageRun,
  succeeded: boolean,
  reached: boolean,
): UsageRun => ({
  ...each,
  cost: null,
  succeeded,
  memories: { briefed: reached ? [MEMORY.id] : [], duringRun: [] },
});

const memoryRuns = (input: {
  withIt: number;
  acceptedWith: number;
  without: number;
  acceptedWithout: number;
  hoursAgo?: (index: number) => number;
}): UsageRun[] => {
  const hoursAgo = input.hoursAgo ?? ((index: number) => 100 - index);

  return [
    ...Array.from({ length: input.withIt }, (_, index) =>
      withMemory(run(0.3, hoursAgo(index)), index < input.acceptedWith, true),
    ),
    ...Array.from({ length: input.without }, (_, index) =>
      withMemory(
        run(0.3, hoursAgo(input.withIt + index)),
        index < input.acceptedWithout,
        false,
      ),
    ),
  ];
};

const NO_BETTER = {
  withIt: 20,
  acceptedWith: 4,
  without: 40,
  acceptedWithout: 30,
};

const BETTER = {
  withIt: 20,
  acceptedWith: 18,
  without: 40,
  acceptedWithout: 20,
};

const memoryPatternAt = async (
  patterns: Patterns,
  runs = memoryRuns(NO_BETTER),
): Promise<Pattern> => {
  await detection({
    patterns,
    runs: { station_build: runs },
    memories: [MEMORY],
  }).sweep();
  const found = patterns.stored.get(MEMORY_KEY);

  if (!found) {
    throw new Error('no memory pattern');
  }

  return found;
};

describe('detecting memories with no effect', () => {
  it('adds a pattern about a memory that, at best, helps its runs by less than 10 points', async () => {
    const patterns = new Patterns();
    const pattern = await memoryPatternAt(patterns);

    expect(pattern).toMatchObject({ type: 'memory', state: 'surfaced' });
    expect([...patterns.stored.keys()]).toEqual([MEMORY_KEY]);
  });

  it('adds none for a memory that is retired, gone or helps', async () => {
    for (const [memories, described] of [
      [[{ ...MEMORY, standing: false }], NO_BETTER],
      [[], NO_BETTER],
      [[MEMORY], BETTER],
    ] as const) {
      const patterns = new Patterns();

      await detection({
        patterns,
        runs: { station_build: memoryRuns(described) },
        memories,
      }).sweep();

      expect(patterns.stored.size).toBe(0);
    }
  });

  it('counts a run a person corrected before accepting it as not accepted', async () => {
    const runs = memoryRuns({
      withIt: 20,
      acceptedWith: 20,
      without: 40,
      acceptedWithout: 30,
    });
    const corrected = runs
      .filter((each) => each.memories.briefed.includes(MEMORY.id))
      .slice(0, 16)
      .map((each) =>
        Correction.noted({
          id: CorrectionId.of(`corr_${each.runId.value}`),
          workspaceId: LINE.workspaceId,
          teamId: LINE.teamId,
          lineId: LINE.id,
          stationId: BUILD.id,
          taskId: each.taskId,
          runId: each.runId,
          source: 'message',
          key: `note:${each.runId.value}`,
          text: 'Put the section back.',
          place: null,
          pair: null,
          reviewedHead: null,
          notePosition: 1,
          author: null,
          at: each.beganAt,
        }).classifiedAs(
          patternClassification({
            key: 'section-left-out',
            summary: 'The section is left out.',
            type: 'station',
          }),
        ),
      );
    const unseen = new Patterns();

    await detection({
      patterns: unseen,
      runs: { station_build: runs },
      memories: [MEMORY],
    }).sweep();

    expect(unseen.stored.size).toBe(0);

    const patterns = new Patterns();

    await detection({
      patterns,
      runs: { station_build: runs },
      memories: [MEMORY],
      corrections: corrected,
    }).sweep();

    const pattern = patterns.stored.get(MEMORY_KEY);

    expect(
      pattern?.evidence.source === 'usage'
        ? pattern.evidence.finding.facts[1]
        : null,
    ).toEqual({
      label: 'Succeeded with no correction when briefed with it',
      value: '4 of 20 runs (20%)',
    });
  });

  it('reads the station’s runs from before a memory only once it reached nearly every run since', async () => {
    const beforeReads: RunsBeforeRead[] = [];
    const before = Array.from({ length: 30 }, (_, index) =>
      withMemory(run(0.3, 1030 - index), true, false),
    );
    const since = memoryRuns({
      withIt: 20,
      acceptedWith: 4,
      without: 2,
      acceptedWithout: 2,
    });
    const alone = new Patterns();

    await detection({
      patterns: alone,
      runs: { station_build: since },
      memories: [MEMORY],
      beforeReads,
    }).sweep();

    expect(alone.stored.size).toBe(0);
    expect(beforeReads).toEqual([
      {
        count: 60,
        kept: 'any',
        from: new Date(MEMORY.standingSince.getTime() - 30 * DAY_MS),
        before: MEMORY.standingSince,
        setups: ['config_old'],
      },
    ]);

    const patterns = new Patterns();

    await detection({
      patterns,
      runs: { station_build: [...before, ...since] },
      memories: [MEMORY],
    }).sweep();

    const pattern = patterns.stored.get(MEMORY_KEY);

    expect(
      pattern?.evidence.source === 'usage'
        ? pattern.evidence.finding.facts[2]
        : null,
    ).toEqual({
      label: 'Succeeded with no correction without it',
      value:
        '32 of 32 runs (100%): 2 since it was approved, 30 before it on the same agent setup',
    });

    const unread: RunsBeforeRead[] = [];

    await detection({
      patterns: new Patterns(),
      runs: { station_build: memoryRuns(NO_BETTER) },
      memories: [MEMORY],
      beforeReads: unread,
    }).sweep();

    expect(unread).toEqual([]);
  });

  it('changes nothing when it sweeps the same runs again', async () => {
    const patterns = new Patterns();
    const runs = memoryRuns(NO_BETTER);
    await memoryPatternAt(patterns, runs);

    await detection({
      patterns,
      runs: { station_build: runs },
      memories: [MEMORY],
    }).sweep();

    expect(patterns.saved).toEqual([]);
  });

  const fixingAt = async (
    patterns: Patterns,
    input: {
      memory: UsageMemory;
      review: MemoryReview | null;
      afterReads?: RunsAfterRead[];
      reviewed?: string[];
    },
  ): Promise<Pattern | undefined> => {
    const known = await memoryPatternAt(patterns);
    patterns.stored.set(
      known.key,
      known.filed(
        {
          kind: 'memory-change',
          revisionId: MEMORY.id,
          retirementId: 'retirement_1',
        },
        NOW,
      ),
    );

    await detection({
      patterns,
      runs: { station_build: memoryRuns(NO_BETTER) },
      afterFix: memoryRuns(NO_BETTER),
      memories: [input.memory],
      review: input.review,
      afterReads: input.afterReads,
      reviewed: input.reviewed,
      now: new Date(NOW.getTime() + 40 * 24 * HOUR_MS),
    }).sweep();

    return patterns.stored.get(known.key);
  };

  it('waits for the team while the change is open, with no time limit, and reads no run after the fix', async () => {
    for (const pullRequest of [null, PULL_REQUEST]) {
      const afterReads: RunsAfterRead[] = [];
      const reviewed: string[] = [];
      const patterns = new Patterns();
      const pattern = await fixingAt(patterns, {
        memory: MEMORY,
        review: { state: 'pending', pullRequest },
        afterReads,
        reviewed,
      });

      expect(pattern?.state).toBe('fixing');
      expect(progressOf(pattern)).toBeNull();
      expect(afterReads).toEqual([]);
      expect(reviewed).toEqual([
        'latest of memory_pnpm',
        'memory_pnpm in retirement_1',
      ]);
      expect(patterns.saved).toEqual([]);
    }
  });

  it('resolves once the memory is retired, without asking for its review', async () => {
    const reviewed: string[] = [];
    const pattern = await fixingAt(new Patterns(), {
      memory: { ...MEMORY, standing: false },
      review: { state: 'pending', pullRequest: PULL_REQUEST },
      reviewed,
    });

    expect(pattern?.state).toBe('resolved');
    expect(reviewed).toEqual([]);
  });

  it('resolves once the team applied the change', async () => {
    const pattern = await fixingAt(new Patterns(), {
      memory: MEMORY,
      review: { state: 'applied', pullRequest: PULL_REQUEST },
    });

    expect(pattern?.state).toBe('resolved');
  });

  it('is dismissed by nobody in Spotlight once the team kept the memory, until the memory review holds it', async () => {
    const heldUntil = new Date(NOW.getTime() + 90 * 24 * HOUR_MS);
    const pattern = await fixingAt(new Patterns(), {
      memory: MEMORY,
      review: {
        state: 'rejected',
        pullRequest: PULL_REQUEST,
        decidedAt: NOW,
        heldUntil,
      },
    });

    expect(pattern).toMatchObject({
      state: 'dismissed',
      dismissal: { by: null, until: heldUntil },
      history: { dismissed: 1, closed: 0 },
    });
  });

  const REVIEW_KEY = 'usage:ineffective-memory:station_review:memory_pnpm';
  const HELD_UNTIL = new Date(NOW.getTime() + 90 * 24 * HOUR_MS);
  const KEPT: MemoryReview = {
    state: 'rejected',
    pullRequest: PULL_REQUEST,
    decidedAt: NOW,
    heldUntil: HELD_UNTIL,
  };
  const atBoth = () => ({
    station_build: memoryRuns(NO_BETTER),
    station_review: memoryRuns(NO_BETTER),
  });

  const filedAtBuild = async (patterns: Patterns): Promise<void> => {
    await detection({ patterns, runs: atBoth(), memories: [MEMORY] }).sweep();
    const atBuild = patterns.stored.get(MEMORY_KEY);

    if (!atBuild) {
      throw new Error('no memory pattern at Implementation');
    }

    patterns.stored.set(
      MEMORY_KEY,
      atBuild.filed(
        {
          kind: 'memory-change',
          revisionId: MEMORY.id,
          retirementId: 'retirement_1',
        },
        NOW,
      ),
    );
  };

  it('holds the pattern of every other station back while the change of its memory waits for the team, and reads the review once per memory', async () => {
    const patterns = new Patterns();
    await filedAtBuild(patterns);
    expect(patterns.stored.get(REVIEW_KEY)?.state).toBe('surfaced');

    const reviewed: string[] = [];
    await detection({
      patterns,
      runs: atBoth(),
      memories: [MEMORY],
      latest: { state: 'pending', pullRequest: PULL_REQUEST },
      review: { state: 'pending', pullRequest: PULL_REQUEST },
      reviewed,
      now: new Date(NOW.getTime() + HOUR_MS),
    }).sweep();

    expect(patterns.stored.get(MEMORY_KEY)?.state).toBe('fixing');
    expect(patterns.stored.get(REVIEW_KEY)?.state).toBe('watching');
    expect(reviewed).toEqual([
      'latest of memory_pnpm',
      'memory_pnpm in retirement_1',
    ]);
  });

  it('surfaces no new pattern about a memory whose change waits for the team', async () => {
    const patterns = new Patterns();

    await detection({
      patterns,
      runs: { station_build: memoryRuns(NO_BETTER) },
      memories: [MEMORY],
      latest: { state: 'pending', pullRequest: null },
    }).sweep();

    expect(patterns.stored.get(MEMORY_KEY)?.state).toBe('watching');
  });

  it('dismisses the pattern of every station once the team kept the memory, until the review holds it', async () => {
    const patterns = new Patterns();
    await filedAtBuild(patterns);

    await detection({
      patterns,
      runs: atBoth(),
      memories: [MEMORY],
      latest: KEPT,
      review: KEPT,
      now: new Date(NOW.getTime() + HOUR_MS),
    }).sweep();

    for (const key of [MEMORY_KEY, REVIEW_KEY]) {
      expect(patterns.stored.get(key)).toMatchObject({
        state: 'dismissed',
        dismissal: { by: null, until: HELD_UNTIL },
        history: { dismissed: 1, closed: 0 },
      });
    }

    await detection({
      patterns,
      runs: atBoth(),
      memories: [MEMORY],
      latest: KEPT,
      now: HELD_UNTIL,
    }).sweep();

    expect(patterns.stored.get(REVIEW_KEY)?.state).toBe('surfaced');
  });

  it('settles a filed pattern on the review its own change names, not on the latest review of its memory', async () => {
    const patterns = new Patterns();
    await filedAtBuild(patterns);

    await detection({
      patterns,
      runs: atBoth(),
      memories: [MEMORY],
      latest: { state: 'pending', pullRequest: PULL_REQUEST },
      review: KEPT,
      now: new Date(NOW.getTime() + HOUR_MS),
    }).sweep();

    expect(patterns.stored.get(MEMORY_KEY)).toMatchObject({
      state: 'dismissed',
      dismissal: { by: null, until: HELD_UNTIL },
    });
    expect(patterns.stored.get(REVIEW_KEY)?.state).toBe('watching');
  });
});

const recordedRunOf = (
  run: RunIdentity,
  change: {
    readonly state?: RunDigestState;
    readonly failures?: readonly ToolFailure[];
    readonly loops?: readonly ToolLoop[];
    readonly setup?: SetupTime;
    readonly earlyReads?: EarlyReads;
    readonly wastedLookups?: WastedLookups;
    readonly agentFingerprint?: string;
  },
): RecordedRun => ({
  runId: run.runId,
  taskId: run.taskId,
  beganAt: run.beganAt,
  agentFingerprint: change.agentFingerprint ?? null,
  attempts: [1],
  digests: [
    RunDigest.of({
      runId: run.runId,
      attempt: 1,
      workspaceId: LINE.workspaceId,
      teamId: LINE.teamId,
      taskId: run.taskId,
      recordedAt: run.beganAt,
      state: change.state ?? 'digested',
      shape: DIGEST_SHAPE,
      failures: change.failures ?? [],
      droppedKinds: 0,
      loops: change.loops ?? [],
      droppedLoopKinds: 0,
      setup: change.setup ?? null,
      earlyReads:
        (change.state ?? 'digested') === 'digested'
          ? (change.earlyReads ?? {
              reads: [],
              droppedReads: 0,
              changed: true,
              calls: 0,
              cost: null,
            })
          : null,
      wastedLookups:
        (change.state ?? 'digested') === 'digested'
          ? (change.wastedLookups ?? { pairs: [], droppedPairs: 0 })
          : null,
      digestedAt: run.beganAt,
    }),
  ],
});

const toolFailureOf = (failed: FailedToolCall): ToolFailure => ({
  tool: failed.tool,
  command: failed.command,
  errorKind: failed.errorKind,
  errorLine: failed.errorLine,
  calls: failed.calls,
  at: failed.beganAt,
  output: failed.output,
  stepsAfter: failed.stepsAfter,
  costAfter: failed.costAfter,
});

const SLOW_SETUP: SetupTime = {
  setupMs: 80_000,
  wallMs: 100_000,
  steps: [{ name: 'setup', ms: 80_000 }],
};

const toolLoopOf = (looped: LoopedToolCall): ToolLoop => ({
  tool: looped.tool,
  command: looped.command,
  input: looped.input,
  inputKey: looped.input ?? '',
  occurrences: looped.occurrences,
  longest: looped.longest,
  calls: looped.calls,
  at: looped.beganAt,
  cost: looped.cost,
});

const loopsOn = (
  tasks: readonly string[],
  hoursAgo: (index: number) => number,
  command = 'npm test',
): LoopedToolCall[] =>
  tasks.map((task, index) => {
    made += 1;
    const beganAt = new Date(NOW.getTime() - hoursAgo(index) * HOUR_MS);

    return {
      runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
      taskId: TaskId.of(task),
      beganAt,
      tool: 'Bash',
      command,
      input: JSON.stringify({ command }),
      occurrences: 1,
      longest: 4,
      calls: 4,
      cost: { amount: 0.08, currency: 'USD' },
    };
  });

const loopPatterns = (patterns: Patterns): Pattern[] =>
  [...patterns.stored.values()].filter(
    (each) =>
      each.evidence.source === 'usage' &&
      each.evidence.detector === 'retry-loop',
  );

describe('detecting retry loops', () => {
  it('adds one codebase pattern per looped tool call of a station, reading the digests of each station once back 14 days for both digest detectors', async () => {
    const patterns = new Patterns();
    const digestReads: UsageDigestsRead[] = [];

    await detection({
      patterns,
      runs: {},
      toolLoops: {
        station_build: [
          ...loopsOn(['task_a', 'task_b', 'task_c'], (i) => 10 + i),
          ...loopsOn(['task_a', 'task_b'], (i) => 20 + i, 'git status'),
        ],
      },
      digestReads,
    }).sweep();

    const found = loopPatterns(patterns);
    expect(found.map((each) => [each.type, each.state, each.summary])).toEqual([
      [
        'codebase',
        'surfaced',
        'Implementation runs repeat npm test up to 4 times in a row on 3 tasks in 14 days',
      ],
    ]);
    expect(digestReads).toEqual([
      { after: new Date(NOW.getTime() - 14 * DAY_MS), until: NOW, runs: 2_000 },
      { after: new Date(NOW.getTime() - 14 * DAY_MS), until: NOW, runs: 2_000 },
    ]);
  });

  it('adds a station pattern, saying why, when the station prompt asks the agents to repeat the call (DOP-26)', async () => {
    const patterns = new Patterns();
    const asked =
      'After each edit, run `npm test` three times to rule out flaky tests.';

    await detection({
      patterns,
      runs: {},
      line: {
        ...LINE,
        stations: [{ ...BUILD, prompt: `Implement the task.\n\n${asked}` }],
      },
      toolLoops: {
        station_build: loopsOn(['task_a', 'task_b', 'task_c'], (i) => 10 + i),
      },
    }).sweep();

    const [found] = loopPatterns(patterns);
    expect(found.type).toBe('station');
    expect(
      found.evidence.source === 'usage'
        ? found.evidence.finding.configCause
        : null,
    ).toEqual({ kind: 'prompt', quote: asked });
  });

  it('reports a station with too many unread attempts as unread for both digest detectors, from one read, and measures nothing there', async () => {
    const reported: unknown[] = [];
    const patterns = new Patterns();

    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      toolLoops: {
        station_build: loopsOn(['task_a', 'task_b', 'task_c'], (i) => 10 + i),
      },
      digestsUnread: 2,
      reported,
    }).sweep();

    expect(loopPatterns(patterns)).toEqual([]);
    expect(reported).toEqual(
      (['failing-tool-call', 'retry-loop'] as const).map(
        (detector) =>
          new UsageReadUnreadError({
            detector,
            lineId: 'line_1',
            stationId: 'station_build',
            counts: { attempts: 5, unread: 2 },
            mostUnread: 0.25,
          }),
      ),
    );
  });
});

interface WastedLookupRun {
  readonly run: RunIdentity;
  readonly pairs: readonly WastedLookup[];
  readonly agentFingerprint: string;
}

interface EarlyReadRun {
  readonly run: RunIdentity;
  readonly reads: readonly EarlyRead[];
}

const ROUTES_READ: EarlyRead = {
  kind: 'read',
  tool: 'Read',
  target: 'repo/src/routes.ts',
  calls: 2,
  firstStep: 4,
};

const OTHER_READ: EarlyRead = { ...ROUTES_READ, target: 'repo/src/other.ts' };

const earlyReadRunsOf = (input: {
  count: number;
  from: Date;
  reads: (index: number) => readonly EarlyRead[];
}): EarlyReadRun[] =>
  Array.from({ length: input.count }, (_, index) => {
    made += 1;
    return {
      run: {
        runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
        taskId: TaskId.of(`task_${index % 4}`),
        beganAt: new Date(input.from.getTime() + (index + 1) * HOUR_MS),
      },
      reads: input.reads(index),
    };
  });

const rediscoveryPatterns = (patterns: Patterns): Pattern[] =>
  [...patterns.stored.values()].filter(
    (each) =>
      each.evidence.source === 'usage' &&
      each.evidence.detector === 'rediscovery',
  );

const MAP_MEMORY: UsageMemory = {
  id: 'memory_map',
  key: 'delivery/map-first',
  body: 'Routes live in repo/src/routes.ts.',
  standing: true,
  standingSince: new Date(NOW.getTime() + DAY_MS),
};

describe('detecting rediscovery', () => {
  const surfaced = async (patterns: Patterns): Promise<Pattern> => {
    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      earlyReadRuns: {
        station_build: earlyReadRunsOf({
          count: 12,
          from: new Date(NOW.getTime() - 2 * DAY_MS),
          reads: (index) => (index < 9 ? [ROUTES_READ] : [OTHER_READ]),
        }),
      },
    }).sweep();
    const found = firstOf(rediscoveryPatterns(patterns));

    if (found === undefined) {
      throw new Error('no rediscovery pattern surfaced');
    }

    return found;
  };

  it('surfaces a memory pattern for a read most runs of a station make before their first change, from the one digest read of the station', async () => {
    const patterns = new Patterns();
    const digestReads: UsageDigestsRead[] = [];

    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      earlyReadRuns: {
        station_build: earlyReadRunsOf({
          count: 12,
          from: new Date(NOW.getTime() - 2 * DAY_MS),
          reads: (index) => (index < 9 ? [ROUTES_READ] : [OTHER_READ]),
        }),
      },
      digestReads,
    }).sweep();

    expect(
      rediscoveryPatterns(patterns).map((each) => [
        each.type,
        each.filesTo,
        each.state,
        each.summary,
      ]),
    ).toEqual([
      [
        'memory',
        'memory',
        'surfaced',
        'Implementation runs read repo/src/routes.ts before their first change in 75% of the last 12 runs',
      ],
    ]);
    expect(digestReads).toEqual([
      { after: new Date(NOW.getTime() - 14 * DAY_MS), until: NOW, runs: 2_000 },
    ]);
  });

  it('waits while the memory is not in place, and resolves once fewer than half of the runs after it repeat the reads', async () => {
    const patterns = new Patterns();
    const found = await surfaced(patterns);
    patterns.stored.set(
      found.key,
      found.filed({ kind: 'memory', proposalId: MAP_MEMORY.id }, NOW),
    );
    const before = earlyReadRunsOf({
      count: 12,
      from: new Date(NOW.getTime() - 2 * DAY_MS),
      reads: () => [ROUTES_READ],
    });
    const fixing = patterns.stored.get(found.key);

    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      earlyReadRuns: { station_build: before },
      memories: [],
      now: new Date(NOW.getTime() + 2 * DAY_MS),
    }).sweep();
    expect(patterns.stored.get(found.key)).toBe(fixing);

    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      earlyReadRuns: {
        station_build: [
          ...before,
          ...earlyReadRunsOf({
            count: 10,
            from: MAP_MEMORY.standingSince,
            reads: (index) =>
              index < 4
                ? [ROUTES_READ]
                : [{ ...OTHER_READ, target: `repo/src/other-${index}.ts` }],
          }),
        ],
      },
      memories: [MAP_MEMORY],
      now: new Date(NOW.getTime() + 3 * DAY_MS),
    }).sweep();
    expect(patterns.stored.get(found.key)?.state).toBe('resolved');
  });

  it('surfaces the pattern again when half or more of the runs after the memory still repeat the reads', async () => {
    const patterns = new Patterns();
    const found = await surfaced(patterns);
    patterns.stored.set(
      found.key,
      found.filed({ kind: 'memory', proposalId: MAP_MEMORY.id }, NOW),
    );

    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      earlyReadRuns: {
        station_build: earlyReadRunsOf({
          count: 10,
          from: MAP_MEMORY.standingSince,
          reads: (index) => (index < 5 ? [ROUTES_READ] : [OTHER_READ]),
        }),
      },
      memories: [MAP_MEMORY],
      now: new Date(NOW.getTime() + 3 * DAY_MS),
    }).sweep();

    expect(patterns.stored.get(found.key)?.state).toBe('surfaced');
  });
});

const SEARCHED_SERVICE: WastedLookup = {
  lookupKind: 'search',
  lookupTool: 'Grep',
  lookupTarget: 'UserService',
  lookupStep: 4,
  laterTool: 'Read',
  laterKey: 'repo/AGENTS.md',
  laterStep: 19,
  calls: 14,
  cost: { amount: 0.12, currency: 'USD' },
  example: 'UserService lives in repo/src/services/user.ts',
};

const wastedLookupRunsOf = (input: {
  count: number;
  from: Date;
  pairs: (index: number) => readonly WastedLookup[];
  agentFingerprint: string;
}): WastedLookupRun[] =>
  Array.from({ length: input.count }, (_, index) => {
    made += 1;
    return {
      run: {
        runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
        taskId: TaskId.of(`task_${index % 4}`),
        beganAt: new Date(input.from.getTime() + (index + 1) * HOUR_MS),
      },
      pairs: input.pairs(index),
      agentFingerprint: input.agentFingerprint,
    };
  });

const wastedOrderPatterns = (patterns: Patterns): Pattern[] =>
  [...patterns.stored.values()].filter(
    (each) =>
      each.evidence.source === 'usage' &&
      each.evidence.detector === 'wasted-order',
  );

describe('detecting a wasted order', () => {
  const BEFORE = wastedLookupRunsOf({
    count: 12,
    from: new Date(NOW.getTime() - 2 * DAY_MS),
    pairs: (index) => (index < 8 ? [SEARCHED_SERVICE] : []),
    agentFingerprint: 'config_old',
  });

  it('surfaces a station pattern that files a config search for a lookup that a later call names in most runs, from the one digest read of the station', async () => {
    const patterns = new Patterns();
    const digestReads: UsageDigestsRead[] = [];

    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      wastedLookupRuns: { station_build: BEFORE },
      digestReads,
    }).sweep();

    expect(
      wastedOrderPatterns(patterns).map((each) => [
        each.type,
        each.filesTo,
        each.state,
        each.summary,
      ]),
    ).toEqual([
      [
        'station',
        'search',
        'surfaced',
        'Implementation runs search Grep "UserService" before Read repo/AGENTS.md names it, in 67% of the last 12 runs',
      ],
    ]);
    expect(digestReads).toEqual([
      { after: new Date(NOW.getTime() - 14 * DAY_MS), until: NOW, runs: 2_000 },
    ]);
  });

  it('waits for runs on a new station config after the search, and resolves once fewer than half of them show the pair', async () => {
    const patterns = new Patterns();
    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      wastedLookupRuns: { station_build: BEFORE },
    }).sweep();
    const [found] = wastedOrderPatterns(patterns);

    patterns.stored.set(
      found.key,
      found.filed({ kind: 'search' }, NOW).configChangeMerged(MERGED_NOW),
    );
    const stillOld = wastedLookupRunsOf({
      count: 12,
      from: NOW,
      pairs: () => [SEARCHED_SERVICE],
      agentFingerprint: 'config_old',
    });

    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      wastedLookupRuns: { station_build: [...BEFORE, ...stillOld] },
      now: new Date(NOW.getTime() + DAY_MS),
    }).sweep();
    expect(patterns.stored.get(found.key)?.state).toBe('fixing');

    await detection({
      patterns,
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      wastedLookupRuns: {
        station_build: [
          ...BEFORE,
          ...stillOld,
          ...wastedLookupRunsOf({
            count: 10,
            from: NOW,
            pairs: (index) => (index < 4 ? [SEARCHED_SERVICE] : []),
            agentFingerprint: 'config_new',
          }),
        ],
      },
      now: new Date(NOW.getTime() + DAY_MS),
    }).sweep();
    expect(patterns.stored.get(found.key)?.state).toBe('resolved');
  });
});

describe('detecting needless asks', () => {
  const GO_AHEAD = 'Good, finish it; CI and the team review decide the merge.';

  const askAt = (index: number, task: string): StationAsk => {
    const at = new Date(NOW.getTime() - (10 + index) * HOUR_MS);

    return {
      runId: RunId.of(`run_ask_${index}`),
      taskId: TaskId.of(task),
      position: 8,
      askedAt: at,
      stationPosition: 3,
      suggestsDone: index === 0,
      answer: { position: 9, at: new Date(at.getTime() + HOUR_MS) },
      // Handed over as done.
      next: {
        runId: RunId.of(`run_ask_${index}`),
        followUp: { kind: 'passed', move: null },
      },
    };
  };

  const answerTo = (ask: StationAsk, text: string, corrects: boolean) => {
    const noted = Correction.noted({
      id: CorrectionId.of(`corr_${ask.runId.value}`),
      workspaceId: LINE.workspaceId,
      teamId: LINE.teamId,
      lineId: LINE.id,
      stationId: BUILD.id,
      taskId: ask.taskId,
      runId: ask.runId,
      source: 'message',
      key: `note:${ask.taskId.value}:9`,
      text,
      place: null,
      pair: null,
      reviewedHead: null,
      notePosition: 9,
      author: null,
      at: ask.askedAt,
    });

    return noted.classifiedAs(
      corrects
        ? patternClassification({
            key: 'missing-changelog-line',
            summary: 'Adds no CHANGELOG line',
            type: 'station',
          })
        : NOT_A_PATTERN,
    );
  };

  const TASKS = ['task_a', 'task_b', 'task_c', 'task_d', 'task_e'];

  it('adds a station pattern for asks a person only let go on, and none for answers that correct the run', async () => {
    const asks = TASKS.map((task, index) => askAt(index, task));
    const patterns = new Patterns();

    await detection({
      patterns,
      runs: {},
      asks: { station_build: asks },
      corrections: asks.map((each) => answerTo(each, GO_AHEAD, false)),
    }).sweep();

    const found = [...patterns.stored.values()].filter(
      (each) =>
        each.evidence.source === 'usage' &&
        each.evidence.detector === 'needless-ask',
    );
    expect(found.map((each) => [each.type, each.state, each.summary])).toEqual([
      [
        'station',
        'surfaced',
        'Implementation asks a person to approve what it then does on its own: 5 times on 5 tasks in 14 days',
      ],
    ]);

    const corrected = new Patterns();
    await detection({
      patterns: corrected,
      runs: {},
      asks: { station_build: asks },
      corrections: asks.map((each) =>
        answerTo(each, 'Yes, add a CHANGELOG line.', true),
      ),
    }).sweep();
    expect(
      [...corrected.stored.values()].filter(
        (each) =>
          each.evidence.source === 'usage' &&
          each.evidence.detector === 'needless-ask',
      ),
    ).toEqual([]);
  });

  it('reports an asks read cut at its cap and measures nothing there', async () => {
    const reported: unknown[] = [];

    await detection({
      patterns: new Patterns(),
      runs: {},
      line: { ...LINE, stations: [BUILD] },
      asksCut: true,
      reported,
    }).sweep();

    expect(reported).toEqual([
      new UsageReadCutError({
        detector: 'needless-ask',
        lineId: 'line_1',
        stationId: 'station_build',
        cap: { most: 2000, of: 'asks' },
      }),
    ]);
  });
});
