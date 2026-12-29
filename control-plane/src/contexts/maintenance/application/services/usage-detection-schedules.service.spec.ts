import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { RunTrailsPort } from '@maintenance/application/ports/run-trails.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import { UsageDetectionSchedules } from '@maintenance/application/services/usage-detection-schedules.service';
import {
  DIGESTS_SETTLE_MS,
  SWEEP_EVERY_MS,
  UsageDetectionSchedule,
  type UsageDetectionScope,
} from '@maintenance/domain/aggregates/usage-detection-schedule.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import { UsageDetectionScheduleVersionConflictError } from '@maintenance/domain/exceptions/usage-detection-schedule-version-conflict.error';
import type { UsageDetectionScheduleRepository } from '@maintenance/domain/repositories/usage-detection-schedule.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T14:15:00.000Z');
const at = (ms: number): Date => new Date(NOW.getTime() + ms);

const lineOf = (id: string): MaintainedLine => ({
  id: LineId.of(id),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  name: id,
  repositories: [],
  enabled: true,
  files: false,
  searches: false,
  maxOpen: 2,
  searchMaxOpen: 1,
  needsStation: false,
  stationWarning: null,
  stationDelivers: null,
  station: null,
  stations: [],
  source: null,
});

class Schedules implements UsageDetectionScheduleRepository {
  readonly stored = new Map<string, UsageDetectionSchedule>();

  async ofLine(lineId: LineId) {
    return this.stored.get(lineId.value) ?? null;
  }

  async lineIds() {
    return [...this.stored.keys()].map((each) => LineId.of(each));
  }

  async add(schedule: UsageDetectionSchedule) {
    if (!this.stored.has(schedule.lineId.value)) {
      this.stored.set(schedule.lineId.value, schedule);
    }
  }

  async save(schedule: UsageDetectionSchedule) {
    const stored = this.stored.get(schedule.lineId.value);

    if (stored && stored.version !== schedule.version) {
      throw new UsageDetectionScheduleVersionConflictError();
    }

    this.stored.set(
      schedule.lineId.value,
      UsageDetectionSchedule.rehydrate({
        lineId: schedule.lineId,
        sweepDueAt: schedule.sweepDueAt,
        digestedAt: schedule.digestedAt,
        job: schedule.job,
        version: schedule.version + 1,
      }),
    );
  }

  async remove(schedule: UsageDetectionSchedule) {
    this.stored.delete(schedule.lineId.value);
  }

  async nextDue(now: Date) {
    return [...this.stored.values()].find((each) => each.isDue(now)) ?? null;
  }
}

const scheduling = (
  lines: MaintainedLine[],
  linesDown = false,
  conflicts = { left: 0 },
  {
    schedules = new Schedules(),
    unread = [],
  }: { schedules?: Schedules; unread?: MaintainedLine[] } = {},
) => {
  const reported: unknown[] = [];
  const clock = { at: NOW };
  const looked: { lineId: string; scope: UsageDetectionScope }[] = [];
  const service = new UsageDetectionSchedules(
    schedules,
    partial<DetectUsagePatterns>({
      detected: async (line, scope) => {
        looked.push({ lineId: line.id.value, scope });
        if (conflicts.left > 0) {
          conflicts.left -= 1;
          throw new PatternVersionConflictError();
        }
      },
    }),
    partial<LinesPort>({
      all: async () => {
        if (linesDown) {
          throw new Error('lines are down');
        }

        return lines;
      },
      line: async (lineId) =>
        lines.find((each) => each.id.equals(lineId)) ?? null,
    }),
    {
      among: async (lineIds) =>
        lineIds.filter((lineId) =>
          [...lines, ...unread].some((each) => each.id.equals(lineId)),
        ),
    },
    partial<RunTrailsPort>({
      recordedAttemptOf: async (runId, attempt) =>
        runId.value === 'run_task'
          ? {
              runId,
              attempt,
              workspaceId: WorkspaceId.of('ws_1'),
              teamId: TeamId.of('team_1'),
              taskId: TaskId.of('task_1'),
              recordedAt: clock.at,
            }
          : null,
    }),
    partial<WorkPort>({
      task: async (taskId) => ({
        id: taskId,
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        lineId: LineId.of('line_1'),
        title: 'A task',
        finishedAt: null,
        pullRequests: [],
      }),
    }),
    { now: () => clock.at, sleep: async () => {} },
    { inTransaction: (work) => work() },
    partial<LoggerPort>({ info: () => {}, warn: () => {}, error: () => {} }),
    { report: (error) => reported.push(error) },
    telemetryInMemory(),
  );
  const ticked = async (time: Date) => {
    clock.at = time;
    await service.processDue();
    await service.idle();
  };

  return { service, schedules, looked, clock, ticked, reported };
};

describe('when usage pattern detection looks at a line (DOP-6)', () => {
  it('sweeps each line at once the first time, and not again before 6 hours', async () => {
    const { looked, ticked } = scheduling([lineOf('line_1'), lineOf('line_2')]);

    await ticked(NOW);
    await ticked(NOW);
    await ticked(at(SWEEP_EVERY_MS - 1));

    expect(looked).toEqual([
      { lineId: 'line_1', scope: 'sweep' },
      { lineId: 'line_2', scope: 'sweep' },
    ]);
  });

  it('keeps its schedule across a restart, so a restart neither sweeps at once nor puts the sweep off', async () => {
    const first = scheduling([lineOf('line_1')]);

    await first.ticked(NOW);

    const restarted = scheduling([lineOf('line_1')]);
    for (const [key, schedule] of first.schedules.stored) {
      restarted.schedules.stored.set(key, schedule);
    }

    await restarted.ticked(at(60_000));
    expect(restarted.looked).toEqual([]);

    await restarted.ticked(at(SWEEP_EVERY_MS + 60_000));
    expect(restarted.looked).toEqual([{ lineId: 'line_1', scope: 'sweep' }]);
  });

  it('runs the digest detectors on the line of a digested task run once the digests settled', async () => {
    const { service, looked, ticked } = scheduling([lineOf('line_1')]);

    await ticked(NOW);
    looked.length = 0;

    await service.digested(RunId.of('run_task'), 1);
    await service.digested(RunId.of('run_task'), 2);
    await service.digested(RunId.of('run_replay'), 1);
    await ticked(at(DIGESTS_SETTLE_MS - 1));
    expect(looked).toEqual([]);

    await ticked(at(DIGESTS_SETTLE_MS));
    await ticked(at(DIGESTS_SETTLE_MS + 60_000));
    expect(looked).toEqual([{ lineId: 'line_1', scope: 'digests' }]);
  });

  it('sweeps a line within a tick when a person asks', async () => {
    const { service, looked, ticked } = scheduling([lineOf('line_1')]);

    await ticked(NOW);
    looked.length = 0;

    const asked = await service.sweepAsked(LineId.of('line_1'));
    await ticked(at(1_000));

    expect(asked.sweepDueAt).toEqual(NOW);
    expect(looked).toEqual([{ lineId: 'line_1', scope: 'sweep' }]);
  });

  it('sweeps the line once when a person asks while Spotlight writes its schedule', async () => {
    const { service, schedules, looked, clock, ticked } = scheduling([
      lineOf('line_1'),
    ]);
    const line = LineId.of('line_1');

    await ticked(NOW);
    clock.at = at(60 * 60 * 1000);

    const read = schedules.ofLine.bind(schedules);
    let written = false;
    schedules.ofLine = async (lineId) => {
      const found = await read(lineId);

      if (found && !written) {
        written = true;
        await schedules.save(found);
      }

      return found;
    };

    expect((await service.sweepAsked(line)).isDue(clock.at)).toBe(true);
    await ticked(clock.at);
    await ticked(at(60 * 60 * 1000 + 60_000));

    expect(looked.map((each) => each.scope)).toEqual(['sweep', 'sweep']);
  });

  it('does not mark a sweep a person asked for as looked at while a station of it lost a race, and sweeps the line again', async () => {
    const conflicts = { left: 0 };
    const { service, schedules, looked, ticked } = scheduling(
      [lineOf('line_1')],
      false,
      conflicts,
    );

    await ticked(NOW);
    looked.length = 0;
    conflicts.left = 1;

    await service.sweepAsked(LineId.of('line_1'));
    await ticked(at(1_000));

    expect(looked).toEqual([{ lineId: 'line_1', scope: 'sweep' }]);
    expect(schedules.stored.get('line_1')?.sweepDueAt).toEqual(NOW);

    await ticked(at(60 * 60_000));

    expect(looked).toEqual([
      { lineId: 'line_1', scope: 'sweep' },
      { lineId: 'line_1', scope: 'sweep' },
    ]);
    expect(schedules.stored.get('line_1')?.sweepDueAt).toEqual(
      at(60 * 60_000 + SWEEP_EVERY_MS),
    );
  });

  it('still looks at the lines it has schedules for when it cannot read the lines', async () => {
    const { schedules, looked, ticked, reported } = scheduling(
      [lineOf('line_1')],
      true,
    );

    schedules.stored.set(
      'line_1',
      UsageDetectionSchedule.first(LineId.of('line_1'), NOW),
    );
    await ticked(NOW);

    expect(reported).toHaveLength(1);
    expect(looked).toEqual([{ lineId: 'line_1', scope: 'sweep' }]);
  });

  it('drops the schedule of a line that is gone', async () => {
    const { schedules, ticked } = scheduling([lineOf('line_1')]);

    schedules.stored.set(
      'line_gone',
      UsageDetectionSchedule.first(LineId.of('line_gone'), NOW),
    );
    await ticked(NOW);

    expect([...schedules.stored.keys()]).toEqual(['line_1']);
  });

  it('keeps the schedule of a line that one server can read and another cannot, and sweeps the line no more often', async () => {
    const schedules = new Schedules();
    const both = [lineOf('line_1'), lineOf('line_2')];
    const reads = scheduling(both, false, undefined, { schedules });
    const cannot = scheduling([lineOf('line_1')], false, undefined, {
      schedules,
      unread: [lineOf('line_2')],
    });

    await reads.ticked(NOW);
    await reads.ticked(NOW);
    const first = schedules.stored.get('line_2');

    for (const minutes of [10, 20, 30]) {
      await cannot.ticked(at(minutes * 60_000));
      await reads.ticked(at(minutes * 60_000));
    }

    expect(first).toBeDefined();
    expect(schedules.stored.get('line_2')).toBe(first);
    expect(reads.looked).toHaveLength(2);
    expect(cannot.looked).toEqual([]);
  });
});
