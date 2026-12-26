// When Spotlight looks for patterns in how a line is used: after every run it read, and whenever a person asks.
//
//   a run is read                                     // → a look within minutes
//   ten runs are read in one minute                   // → one look
//   a person asks                                     // → a look at everything, at the next turn
//   a person asks, or a run is read, during a look    // → another look after it
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { RunTrailsPort } from '@maintenance/application/ports/run-trails.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import { UsageDetectionSchedules } from '@maintenance/application/services/usage-detection-schedules.service';
import {
  UsageDetectionSchedule,
  type UsageDetectionScope,
} from '@maintenance/domain/aggregates/usage-detection-schedule.aggregate';
import { UsageDetectionScheduleVersionConflictError } from '@maintenance/domain/exceptions/usage-detection-schedule-version-conflict.error';
import type { UsageDetectionScheduleRepository } from '@maintenance/domain/repositories/usage-detection-schedule.repository';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- What happens, one thing each minute ----

const STEPS = [
  'a run is read',
  'a person asks for a look',
  'Spotlight has a turn',
  'the look ends',
  'the look fails',
] as const;

type Step = (typeof STEPS)[number];

interface History {
  readonly line: 'is new' | 'was looked at an hour ago';
  readonly steps: readonly Step[];
}

const HISTORIES: readonly History[] = sequences(STEPS, 5).flatMap((steps) =>
  (['is new', 'was looked at an hour ago'] as const).map((line) => ({
    line,
    steps,
  })),
);

// ---- The model ----

interface Expected {
  // The steps, by their place, that no good look came after in time.
  readonly missed: readonly number[];
  // Whether it looked more often than it was given reasons to.
  readonly needless: boolean;
}

const expectedOf = (_history: History): Expected => ({
  missed: [],
  needless: false,
});

// ---- The driver ----

const START = Date.parse('2026-12-24T10:00:00.000Z');

const LINE = LineId.of('line_1');

// How long after the history Spotlight goes on, with a turn each minute.
const MINUTES_AFTER = 12;

interface Look {
  // The place in the order of all that happened.
  readonly began: number;
  readonly scope: UsageDetectionScope;
  good: boolean;
}

const looksOf = async ({ line, steps }: History): Promise<Expected> => {
  const looks: Look[] = [];
  const reasons: { readonly step: number; readonly came: number }[] = [];
  let stored: UsageDetectionSchedule | null = null;
  let minutes = 0;
  let order = 0;
  let running: {
    readonly look: Look;
    readonly ends: () => void;
    readonly fails: (error: Error) => void;
  } | null = null;

  const schedules: UsageDetectionScheduleRepository = {
    ofLine: async () => stored,
    lineIds: async () => (stored ? [LINE] : []),
    nextDue: async (now) => (stored?.isDue(now) ? stored : null),
    add: async (schedule) => {
      stored = schedule;
    },
    save: async (schedule) => {
      if (stored && stored.version !== schedule.version) {
        throw new UsageDetectionScheduleVersionConflictError();
      }

      stored = UsageDetectionSchedule.rehydrate({
        lineId: schedule.lineId,
        sweepDueAt: schedule.sweepDueAt,
        digestedAt: schedule.digestedAt,
        job: schedule.job,
        version: schedule.version + 1,
      });
    },
    remove: async () => {
      stored = null;
    },
  };
  const place = {
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
  };
  const service = new UsageDetectionSchedules(
    schedules,
    partial<DetectUsagePatterns>({
      detected: (_, scope) =>
        new Promise<void>((ends, fails) => {
          const look: Look = { began: order, scope, good: false };

          looks.push(look);
          running = { look, ends, fails };
        }),
    }),
    partial<LinesPort>({
      all: async () => [partial<MaintainedLine>({ id: LINE })],
      line: async () => partial<MaintainedLine>({ id: LINE }),
    }),
    { among: async (lineIds) => lineIds },
    partial<RunTrailsPort>({
      recordedAttemptOf: async (runId, attempt) => ({
        ...place,
        runId,
        attempt,
        taskId: TaskId.of('task_1'),
        recordedAt: new Date(START),
      }),
    }),
    partial<WorkPort>({
      task: async (id) => ({
        ...place,
        id,
        lineId: LINE,
        title: 'Write the README',
        finishedAt: null,
        pullRequests: [],
      }),
    }),
    {
      now: () => new Date(START + minutes * 60_000),
      sleep: async () => {},
    },
    { inTransaction: (work) => work() },
    partial<LoggerPort>({ info: () => {}, warn: () => {}, error: () => {} }),
    partial<ErrorReportsPort>({ report: () => {} }),
    partial<TelemetryPort>({
      inSpan: async (_name, _ids, run) => run(),
      count: () => {},
    }),
  );
  const settled = () =>
    new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  const over = async (good: boolean): Promise<void> => {
    if (!running) {
      return;
    }

    const { look, ends, fails } = running;

    running = null;

    if (good) {
      look.good = true;
      ends();
    } else {
      fails(new Error('the look failed'));
    }

    await service.idle();
  };
  const turn = async (): Promise<void> => {
    await service.processDue();
    await settled();
  };
  const takes = async (step: Step, at: number): Promise<void> => {
    switch (step) {
      case 'a run is read':
        reasons.push({ step: at, came: order });
        return service.digested(RunId.of('run_1'), 1);
      case 'a person asks for a look':
        reasons.push({ step: at, came: order });
        await service.sweepAsked(LINE);
        return;
      case 'Spotlight has a turn':
        return turn();
      case 'the look ends':
        return over(true);
      case 'the look fails':
        return over(false);
    }
  };

  if (line === 'was looked at an hour ago') {
    await turn();
    await over(true);
    minutes += 60;
    looks.length = 0;
  }

  for (const [at, step] of steps.entries()) {
    minutes += 1;
    order += 1;
    await takes(step, at);
  }

  for (let after = 0; after < MINUTES_AFTER; after += 1) {
    minutes += 1;
    order += 1;
    await over(true);
    await turn();
  }

  await over(true);

  const good = looks.filter((each) => each.good);
  // A new line is looked at without any reason.
  const allowed = reasons.length + (line === 'is new' ? 1 : 0);

  return {
    missed: reasons
      .filter(
        ({ step, came }) =>
          !good.some(
            (look) =>
              look.began > came &&
              (steps[step] === 'a run is read' || look.scope === 'sweep'),
          ),
      )
      .map(({ step }) => step),
    needless: good.length > allowed,
  };
};

oracleProperty({
  id: 'maintenance-usage-looks',
  law: {
    statement:
      'After a run of a line is read, and after a person asks, Spotlight looks for usage patterns of that line again within minutes: a look that begins after it, and ends well. What comes while a look runs gets another look, and so does what came before a look that failed. A person who asks gets a look at everything. Without a new reason Spotlight does not look again that soon.',
    authority:
      "usage-detection-schedule.aggregate.spec.ts: 'has the digest detectors look 2 minutes after the first run digested since they last looked, however many follow (DOP-6)', 'keeps a run digested while a sweep runs for the next look' and 'makes a sweep due now when a person asks, and keeps one asked while it swept'.",
    limits:
      'One line, at most five things a minute apart, and then a turn each minute for twelve minutes. So a look never fails four times, after which Spotlight waits for the next sweep, and the sweep each six hours is in usage-detection-schedules.service.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/aggregates/usage-detection-schedule.aggregate.ts#UsageDetectionSchedule.digested',
    'src/contexts/maintenance/domain/aggregates/usage-detection-schedule.aggregate.ts#UsageDetectionSchedule.sweepAsked',
    'src/contexts/maintenance/domain/aggregates/usage-detection-schedule.aggregate.ts#UsageDetectionSchedule.looked',
    'src/contexts/maintenance/domain/aggregates/usage-detection-schedule.aggregate.ts#UsageDetectionSchedule.scopeAt',
    'src/contexts/maintenance/domain/aggregates/usage-detection-schedule.aggregate.ts#UsageDetectionSchedule.isDue',
    'src/contexts/maintenance/domain/aggregates/usage-detection-schedule.aggregate.ts#UsageDetectionSchedule.dueAt',
    'src/contexts/maintenance/domain/aggregates/usage-detection-schedule.aggregate.ts#UsageDetectionSchedule.digestsDueAt',
    'src/contexts/maintenance/application/services/usage-detection-schedules.service.ts#UsageDetectionSchedules.looked',
    'src/contexts/maintenance/application/services/usage-detection-schedules.service.ts#UsageDetectionSchedules.changed',
    'src/contexts/maintenance/application/services/usage-detection-schedules.service.ts#UsageDetectionSchedules.digested',
    'src/contexts/maintenance/application/services/usage-detection-schedules.service.ts#UsageDetectionSchedules.sweepAsked',
  ],
  histories: HISTORIES,
  label: ({ line, steps }) => `the line ${line}: ${steps.join('; ')}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('looks', await looksOf(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'looks',
      'a good look after each reason, and none without',
      seen(observations, 'looks'),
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
      name: 'a run is never looked at',
      law: 'a good look after each reason, and none without',
      history: { enumerated: 0 },
      corrupt: saying('looks', { missed: [0], needless: false }),
    },
  ],
});
