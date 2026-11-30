import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { RoutesPort } from '@maintenance/application/ports/routes.port';
import type {
  FiledMaintenanceTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { MaintenanceSlotsFullError } from '@maintenance/domain/exceptions/maintenance-slots-full.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { checksAfterHandOverFindings } from '@maintenance/domain/services/usage-detectors/checks-after-hand-over';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const LINE_ID = LineId.of('line_1');

const BUILD = { id: StationId.of('station_build'), name: 'Implementation' };

const REVIEW = { id: StationId.of('station_review'), name: 'Review' };

const bounced = (): Pattern =>
  Pattern.ofFinding({
    id: PatternId.of('pattern_bounce'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LINE_ID,
    finding: UsageFinding.found({
      detector: 'hand-off-bounce',
      stationId: BUILD.id,
      subject: REVIEW.id.value,
      summary:
        'Review sent work from Implementation back on 3 tasks in the last 14 days',
      proposal:
        'Agree on what work from Implementation must have before Review takes it',
      measure: {
        value: 3,
        threshold: 3,
        unit: 'tasks sent back',
        currency: null,
      },
      runs: 3,
      tasks: 3,
      from: new Date(NOW.getTime() - 3 * 24 * 60 * 60 * 1000),
      to: NOW,
      agentFingerprint: null,
      facts: [],
      examples: [
        {
          runId: RunId.of('run_1'),
          taskId: TaskId.of('task_1'),
          beganAt: NOW,
          note: 'Sent back with no reason given',
          output: null,
        },
      ],
      namedTasks: [],
    }),
    now: NOW,
    surfaces: true,
  });

const filing = (pattern: Pattern) => {
  const saved: Pattern[] = [];
  const asked: string[] = [];
  const patterns = partial<PatternRepository>({
    find: async () => pattern,
    ofLineLocked: async () => [pattern],
    save: async (each) => {
      saved.push(each);
    },
  });
  const lines = partial<LinesPort>({
    line: async () => ({
      id: LINE_ID,
      workspaceId: pattern.workspaceId,
      teamId: pattern.teamId,
      name: 'Delivery',
      repositories: [],
      enabled: true,
      files: true,
      maxOpen: 0,
      needsStation: false,
      station: BUILD,
      stations: [BUILD, REVIEW],
    }),
  });
  const work = partial<WorkPort>({
    file: async () => {
      asked.push('task');
      return TaskId.of('task_fix');
    },
  });
  const routes = partial<RoutesPort>({
    search: async () => {
      asked.push('search');
      return { outcome: 'refused', reason: 'not asked' };
    },
    remember: async () => {
      asked.push('memory');
      throw new Error('not asked');
    },
  });

  return {
    saved,
    asked,
    filing: new PatternFiling(
      patterns,
      partial<CorrectionRepository>({}),
      lines,
      work,
      routes,
      { now: () => NOW, sleep: async () => {} },
      { inTransaction: (work) => work() },
    ),
  };
};

describe('filing a pattern the team takes', () => {
  it('sends it to fixing by the team at once, with no task, search or memory, and holds no slot', async () => {
    const pattern = bounced();
    const { filing: files, saved, asked } = filing(pattern);

    expect(pattern.filesTo).toBe('team');

    const filed = await files.file(pattern.id, UserId.of('user_1'));

    expect(filed.state).toBe('fixing');
    expect(filed.route).toEqual({ kind: 'team' });
    expect(filed.fixingSince).toEqual(NOW);
    expect(saved).toEqual([filed]);
    expect(asked).toEqual([]);
  });
});

const CHECKS_LINE: MaintainedLine = {
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  name: 'Default',
  repositories: ['acme/api'],
  enabled: true,
  files: false,
  maxOpen: 1,
  needsStation: false,
  station: BUILD,
  stations: [BUILD],
};

let made = 0;

const checksPattern = (command = 'npm test'): Pattern => {
  made += 1;
  const detected = checksAfterHandOverFindings({
    station: BUILD,
    read: {
      kind: 'read',
      failures: ['task_a', 'task_b', 'task_c'].map((task, index) => ({
        runId: RunId.of(`run_${made}_${index}`),
        taskId: TaskId.of(task),
        beganAt: new Date(NOW.getTime() - (3 - index) * 60_000),
        repository: 'acme/api',
        command,
        output: `FAIL on ${task}`,
      })),
    },
    names: new Map(),
    now: NOW,
  });

  if (detected.kind === 'unmeasured') {
    throw new Error('the checks were not measured');
  }

  const [finding] = detected.findings;

  return Pattern.ofFinding({
    id: PatternId.of(`pattern_${made}`),
    workspaceId: CHECKS_LINE.workspaceId,
    teamId: CHECKS_LINE.teamId,
    lineId: CHECKS_LINE.id,
    finding,
    now: NOW,
    surfaces: true,
  });
};

const checksFiling = (input: {
  patterns: Pattern[];
  line?: MaintainedLine;
}) => {
  const stored = new Map(input.patterns.map((each) => [each.id.value, each]));
  const filed: FiledMaintenanceTask[] = [];
  const line = input.line ?? CHECKS_LINE;
  const patterns = partial<PatternRepository>({
    find: async (id) => stored.get(id.value) ?? null,
    ofLineLocked: async () => [...stored.values()],
    save: async (pattern) => {
      stored.set(pattern.id.value, pattern);
    },
  });
  const lines: LinesPort = {
    line: async () => line,
    all: async () => [line],
  };
  const work = partial<WorkPort>({
    file: async (task) => {
      filed.push(task);
      return TaskId.of(`task_fix_${filed.length}`);
    },
  });

  return {
    stored,
    filed,
    service: new PatternFiling(
      patterns,
      partial<CorrectionRepository>({}),
      lines,
      work,
      partial<RoutesPort>({}),
      { now: () => NOW, sleep: async () => {} },
      { inTransaction: (each) => each() },
    ),
  };
};

describe('filing a pattern of checks that fail after hand-over', () => {
  it('files a task at the line’s work station with the usage brief', async () => {
    const pattern = checksPattern();
    const { service, filed, stored } = checksFiling({ patterns: [pattern] });

    const after = await service.file(pattern.id, UserId.of('user_1'));

    expect(filed).toHaveLength(1);
    expect(filed[0]).toMatchObject({
      lineId: CHECKS_LINE.id,
      stationId: BUILD.id,
      filedBy: UserId.of('user_1'),
      title:
        'Stop handing over work that fails its check: Implementation hands over work that fails npm test in acme/api, on 3 tasks in 14 days',
    });
    expect(filed[0].description).toContain('```text\nFAIL on task_c\n```');
    expect(after.state).toBe('filed');
    expect(after.route).toEqual({
      kind: 'task',
      taskId: TaskId.of('task_fix_1'),
    });
    expect(stored.get(pattern.id.value)).toBe(after);
  });

  it('refuses a second task while the line’s maintenance slot is held', async () => {
    const first = checksPattern();
    const second = checksPattern('npm run lint');
    const { service, filed } = checksFiling({ patterns: [first, second] });

    await service.file(first.id, null);

    await expect(service.file(second.id, null)).rejects.toThrow(
      MaintenanceSlotsFullError,
    );
    expect(filed).toHaveLength(1);
  });

  it('files itself when the line files maintenance tasks, and only into a free slot', async () => {
    const first = checksPattern();
    const second = checksPattern('npm run lint');
    const { service, filed, stored } = checksFiling({
      patterns: [first, second],
      line: { ...CHECKS_LINE, files: true },
    });

    await service.fileAutomatically(first.id);
    await service.fileAutomatically(second.id);

    expect(filed.map((each) => each.filedBy)).toEqual([null]);
    expect(stored.get(first.id.value)?.state).toBe('filed');
    expect(stored.get(second.id.value)?.state).toBe('surfaced');
  });

  it('waits for a person when the line does not file maintenance tasks', async () => {
    const pattern = checksPattern();
    const { service, filed, stored } = checksFiling({ patterns: [pattern] });

    await service.fileAutomatically(pattern.id);

    expect(filed).toEqual([]);
    expect(stored.get(pattern.id.value)?.state).toBe('surfaced');
  });
});
