import { PatternReactions } from '@maintenance/application/events/handlers/pattern-reactions.handler';
import type { FixChecksPort } from '@maintenance/application/ports/fix-checks.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { PatternNoticesPort } from '@maintenance/application/ports/pattern-notices.port';
import type {
  MemoryRoute,
  RetirementOutcome,
  RetirementRoute,
  RoutesPort,
  SearchProgress,
  SearchRoute,
} from '@maintenance/application/ports/routes.port';
import type {
  CorrectedTask,
  FiledMaintenanceTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { noLessons } from '@maintenance/application/services/brief-lessons.fake-spec';
import type { BriefLessons } from '@maintenance/application/services/brief-lessons.service';
import type { OutsideChanges } from '@maintenance/application/services/outside-changes.service';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { noLinking } from '@maintenance/application/services/pattern-linking.fake-spec';
import { PatternLinking } from '@maintenance/application/services/pattern-linking.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { aLesson } from '@maintenance/domain/aggregates/lesson.fake-spec';
import {
  SEARCH_CLAIM_MS,
  ON_STATION_SUCCESS,
  Pattern,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { aSearchedPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { aToolCallPattern } from '@maintenance/domain/aggregates/usage-pattern.fake-spec';
import { PatternSearchedAgain } from '@maintenance/domain/events/pattern-searched-again.event';
import { PatternSlotFreed } from '@maintenance/domain/events/pattern-slot-freed.event';
import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import { InvalidTaskEditError } from '@maintenance/domain/exceptions/invalid-task-edit.error';
import { MaintenanceSlotsFullError } from '@maintenance/domain/exceptions/maintenance-slots-full.error';
import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import { UnknownPatternError } from '@maintenance/domain/exceptions/unknown-pattern.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { MergedPullRequest } from '@maintenance/domain/services/addressed-corrections';
import { MAINTENANCE_AGENT_COMMANDS } from '@maintenance/domain/services/maintenance-brief';
import { waitingReasonOf } from '@maintenance/domain/services/pattern-waiting-reason';
import { checksAfterHandOverFindings } from '@maintenance/domain/services/usage-detectors/checks-after-hand-over';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { LeftAtStopError } from '@shared-kernel/application/errors/left-at-stop.error';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const LINE_ID = LineId.of('line_1');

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

const SPEC = {
  id: StationId.of('station_spec'),
  name: 'Spec',
  prompt: null,
  delivers: 'itself' as const,
  deliveryNote: null,
};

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
          steps: [],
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
    ofLine: async () => [pattern],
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
      searches: false,
      maxOpen: 0,
      searchMaxOpen: 1,
      needsStation: false,
      stationWarning: null,
      stationDelivers: null,
      station: BUILD,
      stations: [BUILD, REVIEW],
      source: null,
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
      return { outcome: 'refused', reason: 'not asked', retryAt: NOW };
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
      noLessons,
      noLinking,
      { now: () => NOW, sleep: async () => {} },
      { inTransaction: (work) => work() },
    ),
  };
};

describe('a pattern about how the team works', () => {
  it('is fixing by the team from when it surfaces, and refuses to be filed', async () => {
    const pattern = bounced();
    const { filing: files, saved, asked } = filing(pattern);

    expect(pattern.filesTo).toBe('team');
    expect(pattern.state).toBe('fixing');
    expect(pattern.route).toEqual({ kind: 'team' });

    await expect(files.file(pattern.id, UserId.of('user_1'))).rejects.toThrow(
      InvalidPatternError,
    );
    expect(saved).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('refuses a changed task, since it files none, and has no task to show', async () => {
    const pattern = bounced();
    const { filing: files, saved } = filing(pattern);

    await expect(
      files.file(pattern.id, UserId.of('user_1'), {
        title: 'Agree on hand-offs',
        description: null,
        stationId: null,
      }),
    ).rejects.toThrow(InvalidPatternError);
    await expect(files.draft(pattern.id)).rejects.toThrow(
      PatternNotRoutableError,
    );
    expect(saved).toEqual([]);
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
  searches: false,
  maxOpen: 1,
  searchMaxOpen: 1,
  needsStation: false,
  stationWarning: null,
  stationDelivers: null,
  station: BUILD,
  stations: [BUILD],
  source: null,
};

let made = 0;

const checksPattern = (
  command = 'npm test',
  tasks = ['task_a', 'task_b', 'task_c'],
  surfacedAt = NOW,
): Pattern => {
  made += 1;
  const detected = checksAfterHandOverFindings({
    station: BUILD,
    read: {
      kind: 'read',
      failures: tasks.map((task, index) => ({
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
    now: surfacedAt,
    surfaces: true,
  });
};

const checksFiling = (input: {
  patterns: Pattern[];
  line?: MaintainedLine | (() => MaintainedLine | null);
  refuses?: (task: FiledMaintenanceTask) => boolean;
}) => {
  const stored = new Map(input.patterns.map((each) => [each.id.value, each]));
  const filed: FiledMaintenanceTask[] = [];
  const given = input.line ?? CHECKS_LINE;
  const line = typeof given === 'function' ? given : () => given;
  const patterns = partial<PatternRepository>({
    find: async (id) => stored.get(id.value) ?? null,
    ofLine: async () => [...stored.values()],
    ofLineLocked: async () => [...stored.values()],
    ofWorkspace: async (workspaceId) =>
      [...stored.values()].filter((each) =>
        each.workspaceId.equals(workspaceId),
      ),
    save: async (pattern) => {
      stored.set(pattern.id.value, pattern);
    },
  });
  const lines = partial<LinesPort>({
    line: async () => line(),
  });
  const work = partial<WorkPort>({
    file: async (task) => {
      if (input.refuses?.(task)) {
        throw new Error(`the task could not be filed: ${task.title}`);
      }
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
      noLessons,
      noLinking,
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
      agentCommands: [],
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

    await service.fillSlots(CHECKS_LINE.id);
    await service.fillSlots(CHECKS_LINE.id);

    expect(filed.map((each) => each.filedBy)).toEqual([null]);
    expect(stored.get(first.id.value)?.state).toBe('filed');
    expect(stored.get(second.id.value)?.state).toBe('surfaced');
  });

  it('files nothing by itself at a maintenance station from which no pull request can open, and refuses a person too (R7-6)', async () => {
    const pattern = checksPattern();
    const glossary = {
      ...BUILD,
      name: 'Glossary',
      delivers: 'never' as const,
      deliveryNote: "Glossary can't open pull requests.",
    };
    const { service, filed, stored } = checksFiling({
      patterns: [pattern],
      line: {
        ...CHECKS_LINE,
        files: true,
        station: glossary,
        stations: [glossary],
      },
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(filed).toEqual([]);
    expect(stored.get(pattern.id.value)?.state).toBe('surfaced');
    await expect(service.file(pattern.id, UserId.of('user_1'))).rejects.toThrow(
      "Glossary can't open pull requests",
    );
  });

  it('files no code fix by itself on a line with several work stations that names none, and files one where a person chooses (R11 F13)', async () => {
    const pattern = checksPattern();
    const { service, filed, stored } = checksFiling({
      patterns: [pattern],
      line: {
        ...CHECKS_LINE,
        files: true,
        needsStation: true,
        station: null,
        stations: [SPEC, BUILD],
      },
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(filed).toEqual([]);
    expect(stored.get(pattern.id.value)?.state).toBe('surfaced');

    const after = await service.file(pattern.id, UserId.of('user_1'), {
      title: null,
      description: null,
      stationId: BUILD.id,
    });

    expect(filed.map((each) => each.stationId)).toEqual([BUILD.id]);
    expect(after.state).toBe('filed');
  });

  it('files the highest ranked waiting pattern once a slot frees', async () => {
    const holder = checksPattern();
    const lower = checksPattern('npm run lint');
    const higher = checksPattern('npm run e2e', [
      'task_a',
      'task_b',
      'task_c',
      'task_d',
    ]);
    const { service, filed, stored } = checksFiling({
      patterns: [holder, lower, higher],
      line: { ...CHECKS_LINE, files: true },
    });

    await service.file(holder.id, UserId.of('user_1'));
    await service.fillSlots(CHECKS_LINE.id);
    expect(filed).toHaveLength(1);

    const freed = stored.get(holder.id.value)?.abandoned(NOW);
    if (freed) {
      stored.set(holder.id.value, freed);
    }
    await service.fillSlots(CHECKS_LINE.id);

    expect(filed).toHaveLength(2);
    expect(filed[1].filedBy).toBeNull();
    expect(stored.get(higher.id.value)?.state).toBe('filed');
    expect(stored.get(lower.id.value)?.state).toBe('surfaced');
  });

  it('fills every free slot, the highest ranked first', async () => {
    const lowest = checksPattern();
    const highest = checksPattern('npm run e2e', [
      'task_a',
      'task_b',
      'task_c',
      'task_d',
      'task_e',
    ]);
    const middle = checksPattern('npm run lint', [
      'task_a',
      'task_b',
      'task_c',
      'task_d',
    ]);
    const { service, filed, stored } = checksFiling({
      patterns: [lowest, highest, middle],
      line: { ...CHECKS_LINE, files: true, maxOpen: 2 },
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(filed).toHaveLength(2);
    expect(stored.get(highest.id.value)?.state).toBe('filed');
    expect(stored.get(middle.id.value)?.state).toBe('filed');
    expect(stored.get(lowest.id.value)?.state).toBe('surfaced');
  });

  it('files the longest waiting first among patterns that rank the same', async () => {
    const later = checksPattern();
    const earlier = checksPattern(
      'npm run lint',
      ['task_a', 'task_b', 'task_c'],
      new Date(NOW.getTime() - 60_000),
    );
    const { service, stored } = checksFiling({
      patterns: [later, earlier],
      line: { ...CHECKS_LINE, files: true },
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(stored.get(earlier.id.value)?.state).toBe('filed');
    expect(stored.get(later.id.value)?.state).toBe('surfaced');
  });

  it('leaves the slot to the next pattern when one cannot be filed, and says so', async () => {
    const refused = checksPattern('npm run e2e', [
      'task_a',
      'task_b',
      'task_c',
      'task_d',
    ]);
    const next = checksPattern('npm run lint');
    const { service, filed, stored } = checksFiling({
      patterns: [refused, next],
      line: { ...CHECKS_LINE, files: true },
      refuses: (task) => task.title.includes('npm run e2e'),
    });

    await expect(service.fillSlots(CHECKS_LINE.id)).rejects.toThrow(
      'the task could not be filed',
    );

    expect(filed).toHaveLength(1);
    expect(stored.get(next.id.value)?.state).toBe('filed');
    expect(stored.get(refused.id.value)?.state).toBe('surfaced');
  });

  it('says why the first of several could not be filed', async () => {
    const first = checksPattern('npm run e2e', [
      'task_a',
      'task_b',
      'task_c',
      'task_d',
    ]);
    const second = checksPattern('npm run lint');
    const { service } = checksFiling({
      patterns: [second, first],
      line: { ...CHECKS_LINE, files: true },
      refuses: () => true,
    });

    await expect(service.fillSlots(CHECKS_LINE.id)).rejects.toThrow(
      'npm run e2e',
    );
  });

  it('shows the task it would file, and the work stations it can go to, before filing it', async () => {
    const pattern = checksPattern();
    const { service, filed } = checksFiling({
      patterns: [pattern],
      line: { ...CHECKS_LINE, stations: [SPEC, BUILD] },
    });

    const draft = await service.draft(pattern.id);

    expect(draft.title).toBe(
      'Stop handing over work that fails its check: Implementation hands over work that fails npm test in acme/api, on 3 tasks in 14 days',
    );
    expect(draft.description).toContain('```text\nFAIL on task_c\n```');
    expect(draft.station).toBe(BUILD);
    expect(draft.stations).toEqual([SPEC, BUILD]);
    expect(filed).toEqual([]);
  });

  it('files the task a person changed, at the work station they chose', async () => {
    const pattern = checksPattern();
    const { service, filed } = checksFiling({
      patterns: [pattern],
      line: { ...CHECKS_LINE, stations: [SPEC, BUILD] },
    });

    const after = await service.file(pattern.id, UserId.of('user_1'), {
      title: 'Fix the migration tests that time out',
      description: 'Give the two migration tests a longer timeout.',
      stationId: SPEC.id,
    });

    expect(filed).toEqual([
      {
        lineId: CHECKS_LINE.id,
        stationId: SPEC.id,
        title: 'Fix the migration tests that time out',
        description: 'Give the two migration tests a longer timeout.',
        filedBy: UserId.of('user_1'),
        agentCommands: [],
      },
    ]);
    expect(after.state).toBe('filed');
  });

  it('keeps what a person did not change', async () => {
    const pattern = checksPattern();
    const { service, filed } = checksFiling({ patterns: [pattern] });

    await service.file(pattern.id, UserId.of('user_1'), {
      title: 'Fix the migration tests',
      description: null,
      stationId: null,
    });

    expect(filed[0]).toMatchObject({
      stationId: BUILD.id,
      title: 'Fix the migration tests',
    });
    expect(filed[0].description).toContain('```text\nFAIL on task_c\n```');
  });

  it('files a pattern into one task only, also when a second person asks', async () => {
    const pattern = checksPattern();
    const { service, filed } = checksFiling({
      patterns: [pattern],
      line: { ...CHECKS_LINE, maxOpen: 2 },
    });

    await service.file(pattern.id, UserId.of('user_1'));

    await expect(service.file(pattern.id, UserId.of('user_2'))).rejects.toThrow(
      InvalidPatternError,
    );
    expect(filed).toHaveLength(1);
  });

  it('refuses a title or a description a person left blank, and files nothing', async () => {
    const pattern = checksPattern();
    const { service, filed } = checksFiling({ patterns: [pattern] });

    for (const blank of [{ title: ' ' }, { description: ' ' }]) {
      await expect(
        service.file(pattern.id, UserId.of('user_1'), {
          title: null,
          description: null,
          stationId: null,
          ...blank,
        }),
      ).rejects.toThrow(InvalidTaskEditError);
    }
    expect(filed).toEqual([]);
  });

  it('refuses a station off the line, and files nothing', async () => {
    const pattern = checksPattern();
    const { service, filed, stored } = checksFiling({ patterns: [pattern] });

    await expect(
      service.file(pattern.id, UserId.of('user_1'), {
        title: null,
        description: null,
        stationId: REVIEW.id,
      }),
    ).rejects.toThrow(PatternNotRoutableError);
    expect(filed).toEqual([]);
    expect(stored.get(pattern.id.value)?.state).toBe('surfaced');
  });

  it('waits for a person when the line does not file maintenance tasks', async () => {
    const pattern = checksPattern();
    const { service, filed, stored } = checksFiling({ patterns: [pattern] });

    await service.fillSlots(CHECKS_LINE.id);

    expect(filed).toEqual([]);
    expect(stored.get(pattern.id.value)?.state).toBe('surfaced');
  });
});

const rediscovered = (
  examples: readonly { run: string; task: string; steps: number[] }[],
): Pattern =>
  Pattern.ofFinding({
    id: PatternId.of('pattern_rediscovery'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LINE_ID,
    finding: UsageFinding.found({
      detector: 'rediscovery',
      stationId: BUILD.id,
      subject: null,
      summary:
        'Implementation runs read repo/src/routes.ts before their first change in 80% of the last 10 runs',
      proposal:
        'Remember where the runs start, and add what these files hold to the memory before you approve it',
      measure: { value: 80, threshold: 60, unit: '% of runs', currency: null },
      runs: 10,
      tasks: 3,
      from: new Date(NOW.getTime() - 24 * 60 * 60 * 1000),
      to: NOW,
      agentFingerprint: null,
      facts: [
        {
          label: 'Read before the first change',
          value: 'repo/src/routes.ts in 8 of 10 runs',
        },
      ],
      examples: examples.map((each, index) => ({
        runId: RunId.of(each.run),
        taskId: TaskId.of(each.task),
        beganAt: new Date(NOW.getTime() - index * 60_000),
        note: 'Read repo/src/routes.ts in 4 calls before its first change',
        output: null,
        steps: each.steps,
      })),
      namedTasks: [],
      targets: [JSON.stringify(['read', 'repo/src/routes.ts'])],
    }),
    now: NOW,
    surfaces: true,
  });

const rememberingFiling = (pattern: Pattern) => {
  const remembered: MemoryRoute[] = [];
  const saved: Pattern[] = [];

  return {
    remembered,
    saved,
    service: new PatternFiling(
      partial<PatternRepository>({
        find: async () => pattern,
        ofLineLocked: async () => [pattern],
        ofLine: async () => [pattern],
        save: async (each) => {
          saved.push(each);
        },
      }),
      partial<CorrectionRepository>({}),
      partial<LinesPort>({ line: async () => CHECKS_LINE }),
      partial<WorkPort>({}),
      partial<RoutesPort>({
        remember: async (route) => {
          remembered.push(route);
          return 'memory_proposed';
        },
      }),
      noLessons,
      noLinking,
      { now: () => NOW, sleep: async () => {} },
      { inTransaction: (each) => each() },
    ),
  };
};

describe('filing a pattern of reads the runs repeat', () => {
  it('proposes a memory from the latest example run that cites steps, citing those steps, and fixes the pattern by it', async () => {
    const pattern = rediscovered([
      { run: 'run_9', task: 'task_c', steps: [] },
      { run: 'run_8', task: 'task_b', steps: [2, 5] },
      { run: 'run_7', task: 'task_a', steps: [1] },
    ]);
    const { service, remembered, saved } = rememberingFiling(pattern);

    expect(pattern.filesTo).toBe('memory');

    const filed = await service.file(pattern.id, UserId.of('user_1'));

    expect(remembered).toEqual([
      {
        workspaceId: pattern.workspaceId,
        teamId: pattern.teamId,
        lineId: LINE_ID,
        taskId: TaskId.of('task_b'),
        runId: RunId.of('run_8'),
        cites: { from: 'run', steps: [2, 5] },
        body: 'Before they change anything, runs usually check repo/src/routes.ts. Start there.',
      },
    ]);
    expect(filed.state).toBe('fixing');
    expect(filed.route).toEqual({
      kind: 'memory',
      proposalId: 'memory_proposed',
    });
    expect(saved).toEqual([filed]);
  });

  it('refuses to file when no example run cites a step, and proposes nothing', async () => {
    const pattern = rediscovered([{ run: 'run_9', task: 'task_c', steps: [] }]);
    const { service, remembered, saved } = rememberingFiling(pattern);

    await expect(
      service.file(pattern.id, UserId.of('user_1')),
    ).rejects.toBeInstanceOf(PatternNotRoutableError);
    expect(remembered).toEqual([]);
    expect(saved).toEqual([]);
  });
});

const watchedCorrections = (): Pattern =>
  Pattern.ofCorrection({
    id: PatternId.of('pattern_watched'),
    workspaceId: CHECKS_LINE.workspaceId,
    teamId: CHECKS_LINE.teamId,
    lineId: CHECKS_LINE.id,
    key: 'missing-null-check',
    summary: 'Agents forget the null check on optional settings',
    type: 'codebase',
    member: {
      correctionId: CorrectionId.of('corr_1'),
      taskId: TaskId.of('task_a'),
      stationId: BUILD.id,
      at: NOW,
      by: 'person' as const,
      revert: false,
    },
    surfaces: true,
  });

const watchedFiling = (
  patterns: Pattern[],
  merged: readonly MergedPullRequest[] = [],
  line: MaintainedLine = CHECKS_LINE,
  mergedSince: readonly MergedPullRequest[] = [],
  reads: {
    corrections?: CorrectionRepository['find'];
    task?: WorkPort['task'];
    routes?: Partial<RoutesPort>;
    lessons?: BriefLessons['forPattern'];
  } = {},
) => {
  const stored = new Map(patterns.map((each) => [each.id.value, each]));
  const filed: FiledMaintenanceTask[] = [];

  return {
    stored,
    filed,
    service: new PatternFiling(
      partial<PatternRepository>({
        find: async (id) => stored.get(id.value) ?? null,
        ofLine: async () => [...stored.values()],
        ofLineLocked: async () => [...stored.values()],
        save: async (pattern) => {
          stored.set(pattern.id.value, pattern);
        },
      }),
      partial<CorrectionRepository>({
        find: reads.corrections ?? (async () => []),
      }),
      {
        line: async () => line,
        all: async () => [line],
        countOfTeam: async () => 1,
      },
      partial<WorkPort>({
        file: async (task) => {
          filed.push(task);
          return TaskId.of('task_fix');
        },
        task: reads.task ?? (async () => null),
        mergedPullRequests: async (taskIds) =>
          merged.filter((each) =>
            taskIds.some((taskId) => taskId.equals(each.taskId)),
          ),
        tasksMergedAt: async (_stationIds, since) =>
          mergedSince.filter((each) => each.mergedAt > since),
      }),
      partial<RoutesPort>(reads.routes ?? {}),
      reads.lessons
        ? partial<BriefLessons>({ forPattern: reads.lessons })
        : noLessons,
      noLinking,
      { now: () => NOW, sleep: async () => {} },
      { inTransaction: (each) => each() },
    ),
  };
};

describe('filing a pattern of corrections that is still watched', () => {
  it('files it now when a person asks, before it reaches 3 corrections on 2 tasks', async () => {
    const pattern = watchedCorrections();
    const { service, filed, stored } = watchedFiling([pattern]);

    expect(pattern.state).toBe('watching');

    const after = await service.file(pattern.id, UserId.of('user_1'));

    expect(filed).toHaveLength(1);
    expect(filed[0].title).toBe(
      'Stop a repeated correction: Agents forget the null check on optional settings',
    );
    expect(after.state).toBe('filed');
    expect(after.surfacedAt).toEqual(NOW);
    expect(stored.get(pattern.id.value)).toBe(after);
  });

  it('reads the corrections and tasks of it and its linked followers one at a time, as one transaction’s client needs', async () => {
    const pattern = watchedCorrections();
    const followers = ['pattern_b', 'pattern_c'].map((id) =>
      Pattern.ofCorrection({
        id: PatternId.of(id),
        workspaceId: CHECKS_LINE.workspaceId,
        teamId: CHECKS_LINE.teamId,
        lineId: CHECKS_LINE.id,
        key: `missing-${id}`,
        summary: 'Agents forget the null check on optional ports',
        type: 'codebase',
        member: {
          correctionId: CorrectionId.of(`corr_${id}`),
          taskId: TaskId.of('task_a'),
          stationId: BUILD.id,
          at: NOW,
          by: 'person' as const,
          revert: false,
        },
        surfaces: true,
      }).linkedTo(pattern, 'The same null check', NOW),
    );
    const corrections = ['task_a', 'task_b'].map((task) =>
      Correction.noted({
        id: CorrectionId.of(`corr_${task}`),
        workspaceId: CHECKS_LINE.workspaceId,
        teamId: CHECKS_LINE.teamId,
        lineId: CHECKS_LINE.id,
        stationId: BUILD.id,
        taskId: TaskId.of(task),
        runId: RunId.of(`run_${task}`),
        source: 'message',
        key: `note:${task}`,
        text: 'Null check the optional port',
        place: null,
        pair: null,
        reviewedHead: null,
        notePosition: 1,
        author: null,
        at: NOW,
      }),
    );
    let reading = 0;
    let most = 0;
    const read = async <T>(value: T): Promise<T> => {
      reading += 1;
      most = Math.max(most, reading);
      await new Promise((resolve) => setTimeout(resolve, 0));
      reading -= 1;

      return value;
    };
    const { service, filed, stored } = watchedFiling(
      [pattern, ...followers],
      [],
      CHECKS_LINE,
      [],
      {
        corrections: async () => read(corrections),
        task: async () => read(null),
      },
    );

    await service.file(pattern.id, UserId.of('user_1'));

    expect(filed).toHaveLength(1);
    expect(followers.map((each) => stored.get(each.id.value)?.state)).toEqual([
      'filed',
      'filed',
    ]);
    expect(most).toBe(1);
  });

  it('leaves it watched when its task cannot be filed', async () => {
    const pattern = watchedCorrections();
    const held = checksPattern();
    const { service, stored } = watchedFiling([pattern, held]);

    await service.file(held.id, null);

    await expect(service.file(pattern.id, UserId.of('user_1'))).rejects.toThrow(
      MaintenanceSlotsFullError,
    );
    expect(stored.get(pattern.id.value)?.state).toBe('watching');
  });
});

const MERGED_AFTER = {
  taskId: TaskId.of('task_a'),
  url: 'https://github.com/acme/api/pull/135',
  mergedAt: new Date(NOW.getTime() + 60 * 60 * 1000),
};

const CLEAN_SINCE = [1, 2, 3].map((each) => ({
  taskId: TaskId.of(`task_later_${each}`),
  url: `https://github.com/acme/api/pull/${200 + each}`,
  mergedAt: new Date(NOW.getTime() + (1 + each) * 60 * 60 * 1000),
}));

describe('filing a pattern whose corrections a merged change possibly fixed', () => {
  it('warns in the draft, and has the brief check whether the merged change removed the cause first', async () => {
    const pattern = watchedCorrections();
    const { service } = watchedFiling(
      [pattern],
      [MERGED_AFTER],
      CHECKS_LINE,
      CLEAN_SINCE,
    );

    const draft = await service.draft(pattern.id);

    expect(draft.addressed).toEqual({
      corrections: 1,
      pullRequest: 'https://github.com/acme/api/pull/135',
      tasksSince: 3,
    });
    expect(draft.description).toContain(
      '## Addressed before\n\nThe correction above was fixed on its task in https://github.com/acme/api/pull/135. No one has corrected the same mistake on the 3 tasks merged since at the same stations.',
    );
    expect(draft.description).toContain(
      'If it did, make no change, and say in your hand-over note which change removed it.',
    );
  });

  it('neither warns nor adds the section while too few tasks merged since', async () => {
    const pattern = watchedCorrections();
    const { service } = watchedFiling(
      [pattern],
      [MERGED_AFTER],
      CHECKS_LINE,
      CLEAN_SINCE.slice(1),
    );

    const draft = await service.draft(pattern.id);

    expect(draft.addressed).toBeNull();
    expect(draft.description).not.toContain('## Addressed before');
  });

  it('still files it when a person asks, with the section in the brief', async () => {
    const pattern = watchedCorrections();
    const { service, filed } = watchedFiling(
      [pattern],
      [MERGED_AFTER],
      CHECKS_LINE,
      CLEAN_SINCE,
    );

    await service.file(pattern.id, UserId.of('user_1'));

    expect(filed[0]?.description).toContain('## Addressed before');
  });
});

const toolPattern = (tool: string, error: string, surfacedAt = NOW): Pattern =>
  Pattern.ofFinding({
    id: PatternId.of(`pattern_${tool}`),
    workspaceId: CHECKS_LINE.workspaceId,
    teamId: CHECKS_LINE.teamId,
    lineId: CHECKS_LINE.id,
    finding: UsageFinding.found({
      detector: 'failing-tool-call',
      stationId: BUILD.id,
      subject: JSON.stringify([tool, null, error]),
      summary: `Implementation runs fail ${tool} on 3 tasks in 14 days: ${error}`,
      proposal: `Fix what makes ${tool} fail in the runs`,
      measure: { value: 3, threshold: 3, unit: 'tasks', currency: null },
      runs: 3,
      tasks: 3,
      from: new Date(NOW.getTime() - 60 * 60_000),
      to: NOW,
      agentFingerprint: null,
      facts: [{ label: 'Tool', value: tool }],
      examples: [],
      namedTasks: [],
    }),
    now: surfacedAt,
    surfaces: true,
  });

const missingBash = (): Pattern =>
  toolPattern(
    'bash',
    '<tool_use_error>Error: No such tool available: bash. Tool names are case-sensitive: call Bash instead.</tool_use_error>',
  );

const searchFiling = (input: {
  patterns: Pattern[];
  line?: Partial<MaintainedLine>;
  refusal?: string;
  failure?: Error;
  progress?: SearchProgress['state'];
  whileAsked?: (pattern: Pattern) => Pattern;
  // What an ask waits for before the station answers.
  answering?: () => Promise<void>;
  links?: true;
}) => {
  const stored = new Map(input.patterns.map((each) => [each.id.value, each]));
  const asked: SearchRoute[] = [];
  const reverted: string[] = [];
  const filed: FiledMaintenanceTask[] = [];
  const clock = { at: NOW };
  const line: MaintainedLine = {
    ...CHECKS_LINE,
    files: true,
    searches: true,
    ...input.line,
  };
  const patterns = partial<PatternRepository>({
    find: async (id) => stored.get(id.value) ?? null,
    ofLine: async () => [...stored.values()],
    ofLineLocked: async () => [...stored.values()],
    ofWorkspace: async (workspaceId) =>
      [...stored.values()].filter((each) =>
        each.workspaceId.equals(workspaceId),
      ),
    save: async (pattern) => {
      stored.set(pattern.id.value, pattern);
    },
  });
  const routes = partial<RoutesPort>({
    revert: async (route) => {
      reverted.push(route.pullRequest.value);
      return { outcome: 'proposed' };
    },
    search: async (route) => {
      asked.push(route);
      for (const [id, each] of stored) {
        stored.set(id, input.whileAsked?.(each) ?? each);
      }
      await input.answering?.();
      if (input.failure) {
        throw input.failure;
      }
      return input.refusal === undefined
        ? { outcome: 'requested' }
        : {
            outcome: 'refused',
            reason: input.refusal,
            retryAt: new Date(NOW.getTime() + 60 * 60_000),
          };
    },
    progress: async (): Promise<SearchProgress> => {
      switch (input.progress) {
        case 'ended':
          return {
            state: 'ended',
            reason: 'nothing better',
            waitsFor: 'team',
            comparedOn: null,
            handOver: null,
          };
        case 'proposed':
          return {
            state: 'proposed',
            pullRequest: { state: 'open', url: null },
          };
        case 'waiting':
          return {
            state: 'waiting',
            reason: 'Waiting for 4 more failing runs',
          };
        case 'gone':
        case 'searching':
        case undefined:
          return { state: input.progress ?? 'searching' };
      }
    },
  });

  const lines: LinesPort = {
    line: async () => line,
    all: async () => [line],
    countOfTeam: async () => 1,
  };
  const linking = new PatternLinking(
    patterns,
    lines,
    { twinsFolded: async () => {} },
    { now: () => clock.at, sleep: async () => {} },
    { inTransaction: (each) => each() },
    { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  );

  return {
    stored,
    asked,
    reverted,
    filed,
    clock,
    service: new PatternFiling(
      patterns,
      partial<CorrectionRepository>({ find: async () => [] }),
      lines,
      partial<WorkPort>({
        file: async (task) => {
          filed.push(task);
          return TaskId.of(`task_fix_${filed.length}`);
        },
      }),
      routes,
      noLessons,
      input.links ? linking : noLinking,
      { now: () => clock.at, sleep: async () => {} },
      { inTransaction: (each) => each() },
    ),
  };
};

const searched = (pattern: Pattern): Pattern =>
  pattern.claimedForSearch(NOW).filedToSearch(NOW, NOW);

// A skill never read: no replay can show it, so its search only proposes a change for a canary.
const unusedSkill = (skill: string, value = 60): Pattern =>
  Pattern.ofFinding({
    id: PatternId.of(`pattern_unused_${skill}`),
    workspaceId: CHECKS_LINE.workspaceId,
    teamId: CHECKS_LINE.teamId,
    lineId: CHECKS_LINE.id,
    finding: UsageFinding.found({
      detector: 'unused-skill',
      stationId: BUILD.id,
      subject: skill,
      summary: `Implementation had the skill ${skill} on ${value} runs in a row, and none of them read it`,
      proposal: `Remove the skill ${skill}`,
      measure: {
        value,
        threshold: 30,
        unit: 'runs with the skill and no read of it',
        currency: null,
      },
      runs: value,
      tasks: 2,
      from: new Date(NOW.getTime() - 60 * 60_000),
      to: NOW,
      agentFingerprint: null,
      facts: [],
      examples: [],
      namedTasks: [],
    }),
    now: NOW,
    surfaces: true,
  });

describe('filing on a line that is gone, or whose patterns do not load', () => {
  const at = (
    pattern: Pattern,
    line: MaintainedLine | null,
    ofLineLocked: PatternRepository['ofLineLocked'],
  ) =>
    new PatternFiling(
      partial<PatternRepository>({
        find: async () => pattern,
        ofLine: async () => [pattern],
        ofLineLocked,
      }),
      partial<CorrectionRepository>({}),
      partial<LinesPort>({ line: async () => line }),
      partial<WorkPort>({}),
      partial<RoutesPort>({}),
      noLessons,
      noLinking,
      { now: () => NOW, sleep: async () => {} },
      { inTransaction: (each) => each() },
    );

  it('knows no pattern of a deleted line', async () => {
    const pattern = checksPattern();
    const service = at(pattern, null, async () => [pattern]);

    await expect(service.draft(pattern.id)).rejects.toThrow(
      UnknownPatternError,
    );
    await expect(service.file(pattern.id, UserId.of('user_1'))).rejects.toThrow(
      UnknownPatternError,
    );
  });

  it('files nothing more once a person turned filing off for the line meanwhile', async () => {
    const pattern = checksPattern();
    const lines = [true, false].map((files) => ({ ...CHECKS_LINE, files }));
    const { service, filed } = checksFiling({
      patterns: [pattern],
      line: () => lines.shift() ?? null,
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(filed).toEqual([]);
  });

  it('stops filling the slots when the patterns of the line do not load, and says so', async () => {
    const failure = new Error('the database is gone');
    const service = at(
      checksPattern(),
      { ...CHECKS_LINE, files: true },
      async () => {
        throw failure;
      },
    );

    await expect(service.fillSlots(CHECKS_LINE.id)).rejects.toBe(failure);
  });
});

describe('filing station patterns to searches by itself', () => {
  it('types a tool call that fails because the harness has no such tool as about the station, and asks a search for it as Spotlight', async () => {
    const pattern = missingBash();
    const { service, asked, stored } = searchFiling({ patterns: [pattern] });

    expect(pattern.type).toBe('station');
    expect(pattern.filesTo).toBe('search');

    await service.fillSlots(CHECKS_LINE.id);

    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      patternId: pattern.id,
      stationId: BUILD.id,
      requester: null,
    });
    expect(asked[0].hypothesis).toContain(
      'The agents call the tool bash, which the harness does not provide.',
    );
    expect(stored.get(pattern.id.value)).toMatchObject({
      state: 'fixing',
      route: { kind: 'search' },
      searchRefusal: null,
    });
  });

  it('leaves a pattern the station refused waiting with why, and asks again only when the station said it may take it (R11-P3-27)', async () => {
    const pattern = missingBash();
    const { service, asked, stored, clock } = searchFiling({
      patterns: [pattern],
      refusal: 'Search is off for the station in the Terraform of the line.',
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(stored.get(pattern.id.value)).toMatchObject({
      state: 'surfaced',
      searchClaimedAt: null,
      searchRefusal: {
        at: NOW,
        reason: 'Search is off for the station in the Terraform of the line.',
        retryAt: new Date(NOW.getTime() + 60 * 60_000),
      },
    });

    clock.at = new Date(NOW.getTime() + 59 * 60_000);
    await service.fillSlots(CHECKS_LINE.id);
    expect(asked).toHaveLength(1);

    clock.at = new Date(NOW.getTime() + 60 * 60_000);
    await service.fillSlots(CHECKS_LINE.id);
    expect(asked).toHaveLength(2);
  });

  it('says so on the pattern when Spotlight cannot start its search, and asks again at its next sweep (R11-P3-37)', async () => {
    const pattern = missingBash();
    const failure = new TypeError(
      "Cannot read properties of undefined (reading 'trim')",
    );
    const { service, asked, stored } = searchFiling({
      patterns: [pattern],
      failure,
    });

    await expect(service.fillSlots(CHECKS_LINE.id)).rejects.toBe(failure);

    const failed = present(stored.get(pattern.id.value));

    expect(failed).toMatchObject({
      state: 'surfaced',
      searchClaimedAt: null,
      searchRefusal: null,
      searchFailedAt: NOW,
    });
    expect(
      waitingReasonOf(
        failed,
        'search',
        { files: true, searches: true, takesTasks: true },
        NOW,
      ),
    ).toBe("Spotlight couldn't start the search; it tries again later.");

    await expect(service.fillSlots(CHECKS_LINE.id)).rejects.toBe(failure);
    expect(asked).toHaveLength(2);
  });

  it('asks again for the revert of its worse change before it searches again, as the first ask may meet another open pull request (R11-P3-45)', async () => {
    const change = PullRequestUrl.of('https://github.com/acme/api/pull/41');
    const pattern = searched(missingBash())
      .configChangeMerged({
        pullRequest: change,
        files: null,
        mergedAt: NOW,
        basedOn: null,
        fingerprint: null,
        takenAt: null,
      })
      .changeJudged({
        kind: 'worse',
        confidence: 'medium',
        before: { count: 1, runs: 100 },
        after: { count: 9, runs: 100 },
        pValue: 0.01,
        at: NOW,
      });
    const { service, asked, reverted } = searchFiling({
      patterns: [pattern],
      refusal:
        'Spotlight proposes reverting the change that made the station worse; a person must merge or close it first.',
    });

    expect(pattern.state).toBe('surfaced');

    await service.fillSlots(CHECKS_LINE.id);

    expect(reverted).toEqual([change.value]);
    expect(asked).toHaveLength(1);
  });

  it('leaves the search it asks for once the process stops and files nothing after it, and asks again when the claim lapsed', async () => {
    const stopping = new AbortController();
    const pattern = missingBash();
    const answers = [
      () => {
        stopping.abort();
        return new Promise<void>(() => {});
      },
      async () => {},
    ];
    const { service, asked, filed, stored, clock } = searchFiling({
      patterns: [pattern, checksPattern()],
      answering: async () => answers.shift()?.(),
    });

    await service.fillSlots(CHECKS_LINE.id, stopping.signal);

    expect([asked.length, filed.length]).toEqual([1, 0]);
    expect(stored.get(pattern.id.value)).toMatchObject({
      state: 'surfaced',
      searchClaimedAt: NOW,
    });

    // The next start, before and after the claim lapsed.
    await service.fillSlots(CHECKS_LINE.id);
    expect(asked).toHaveLength(1);

    clock.at = new Date(NOW.getTime() + SEARCH_CLAIM_MS);
    await service.fillSlots(CHECKS_LINE.id);
    expect(asked).toHaveLength(2);
    expect(stored.get(pattern.id.value)?.state).toBe('fixing');
  });

  it('files the next waiting pattern when a station refuses the search', async () => {
    const refused = missingBash();
    const checks = checksPattern();
    const { service, filed, stored } = searchFiling({
      patterns: [refused, checks],
      refusal: 'The station runs a search that takes no more.',
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(stored.get(refused.id.value)?.state).toBe('surfaced');
    expect(filed).toHaveLength(1);
    expect(stored.get(checks.id.value)?.state).toBe('filed');
  });

  it('waits for a person when the line does not search by itself, or files nothing by itself', async () => {
    for (const line of [
      { searches: false },
      { files: false, searches: false },
    ]) {
      const pattern = missingBash();
      const { service, asked, stored } = searchFiling({
        patterns: [pattern],
        line,
      });

      await service.fillSlots(CHECKS_LINE.id);

      expect(asked).toEqual([]);
      expect(stored.get(pattern.id.value)?.state).toBe('surfaced');
    }
  });

  it('asks for a search with no maintenance station on the line, which only a task needs', async () => {
    const pattern = missingBash();
    const checks = checksPattern();
    const { service, asked, filed } = searchFiling({
      patterns: [pattern, checks],
      line: { station: null },
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(asked).toHaveLength(1);
    expect(filed).toEqual([]);
  });

  it('holds a search slot while a pattern’s search still runs, and frees it once the search proposed a change', async () => {
    const running = searched(
      toolPattern('Skill', 'Unknown skill: release-notes'),
    );
    const next = missingBash();

    const busy = searchFiling({ patterns: [running, next] });
    await busy.service.fillSlots(CHECKS_LINE.id);
    expect(busy.asked).toEqual([]);

    const proposed = searchFiling({
      patterns: [running, next],
      progress: 'proposed',
    });
    await proposed.service.fillSlots(CHECKS_LINE.id);
    expect(proposed.asked.map((each) => each.patternId)).toEqual([next.id]);
  });

  it('frees a search slot while a pattern’s search waits for new tasks to prove its candidates on', async () => {
    const waiting = searched(
      toolPattern('Skill', 'Unknown skill: release-notes'),
    );
    const next = missingBash();
    const { service, asked } = searchFiling({
      patterns: [waiting, next],
      progress: 'waiting',
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(asked.map((each) => each.patternId)).toEqual([next.id]);
  });

  it('holds a search slot for a pattern another filling is filing to a search, so that two fillings at once do not pass the line’s most open searches', async () => {
    const claimed = toolPattern(
      'Skill',
      'Unknown skill: release-notes',
    ).claimedForSearch(NOW);
    const { service, asked } = searchFiling({
      patterns: [claimed, missingBash()],
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(asked).toEqual([]);
  });

  it('fills every free search slot, and stops at the line’s most open searches', async () => {
    const first = missingBash();
    const second = toolPattern(
      'Glob',
      'Error: No such tool available: Glob. Glob is not available in this session',
      new Date(NOW.getTime() - 60_000),
    );
    const third = toolPattern('Skill', 'Unknown skill: changelog');
    const { service, asked } = searchFiling({
      patterns: [first, second, third],
      line: { searchMaxOpen: 2 },
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(asked.map((each) => each.patternId)).toEqual([second.id, first.id]);
  });

  it('keeps tasks and searches apart: open maintenance tasks hold back no search, and a running search holds back no task', async () => {
    const task = checksPattern('npm run lint');
    const open = toolPattern('Glob', 'Unknown skill: glob');
    const running = searched(
      toolPattern('Skill', 'Unknown skill: release-notes'),
    );
    const both = searchFiling({
      patterns: [task, missingBash()],
      line: { maxOpen: 1, searchMaxOpen: 1 },
    });

    await both.service.fillSlots(CHECKS_LINE.id);

    expect(both.filed).toHaveLength(1);
    expect(both.asked).toHaveLength(1);

    const searching = searchFiling({
      patterns: [running, open, checksPattern()],
    });

    await searching.service.fillSlots(CHECKS_LINE.id);

    expect(searching.asked).toEqual([]);
    expect(searching.filed).toHaveLength(1);
  });

  it('asks a search a replay can prove before a higher ranked one that only proposes for a canary, and gives those their own slot (DOP-12)', async () => {
    const skill = unusedSkill('grafana');
    const bash = missingBash();

    expect(skill.rank(NOW)).toBeGreaterThan(bash.rank(NOW));

    const { service, asked } = searchFiling({
      patterns: [skill, bash],
      line: { searchMaxOpen: 1 },
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(asked.map((each) => each.patternId)).toEqual([bash.id, skill.id]);
    expect(asked.map((each) => each.evidence?.proof === 'canary')).toEqual([
      false,
      true,
    ]);

    const proposing = searchFiling({
      patterns: [searched(unusedSkill('grafana')), unusedSkill('old'), bash],
    });

    await proposing.service.fillSlots(CHECKS_LINE.id);

    expect(proposing.asked.map((each) => each.patternId)).toEqual([bash.id]);
  });

  it('asks a failing call only a live run refuses as a canary proposal, in the canary slot, beside a search a replay can prove', async () => {
    const refusal =
      'a person already answered this ask: act on their answer, and hand over to review again only with a new question.';
    const unopened = Pattern.ofFinding({
      id: PatternId.of('pattern_unopened'),
      workspaceId: CHECKS_LINE.workspaceId,
      teamId: CHECKS_LINE.teamId,
      lineId: CHECKS_LINE.id,
      finding: UsageFinding.found({
        detector: 'failing-tool-call',
        stationId: BUILD.id,
        subject: JSON.stringify(['Bash', 'spotlight handover', refusal]),
        summary: `Code Review runs fail spotlight handover on 3 tasks: ${refusal}`,
        proposal: null,
        measure: { value: 3, threshold: 3, unit: 'tasks', currency: null },
        runs: 3,
        tasks: 3,
        from: new Date(NOW.getTime() - 60 * 60_000),
        to: NOW,
        agentFingerprint: null,
        facts: [],
        examples: [],
        namedTasks: [{ taskId: TaskId.of('task_unopened'), name: 'A' }],
      }),
      now: NOW,
      surfaces: true,
    });
    const bash = missingBash();
    const { service, asked } = searchFiling({
      patterns: [unopened, bash],
      line: { searchMaxOpen: 1 },
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(asked.map((each) => [each.patternId, each.evidence?.proof])).toEqual(
      expect.arrayContaining([
        [bash.id, undefined],
        [unopened.id, 'canary'],
      ]),
    );
    expect(asked).toHaveLength(2);
  });

  it('asks again at once for a search a station refused when the line changes (DOP-12)', async () => {
    const pattern = missingBash();
    const refusing = searchFiling({
      patterns: [pattern],
      refusal: 'The station took the most requested tests for today.',
    });

    await refusing.service.fillSlots(CHECKS_LINE.id);

    const refused = present(refusing.stored.get(pattern.id.value));

    expect(refused.searchRefusal).not.toBeNull();

    const { service, asked, stored } = searchFiling({
      patterns: [refused],
    });

    await service.fillSlots(CHECKS_LINE.id);
    expect(asked).toEqual([]);

    await service.lineChanged(CHECKS_LINE.id);
    expect(asked.map((each) => each.patternId)).toEqual([pattern.id]);
    expect(stored.get(pattern.id.value)?.state).toBe('fixing');
  });

  it('asks again at once for a search a station refused when a replay lets go of that station’s replay set (DOP-46)', async () => {
    const pattern = missingBash();
    const refusing = searchFiling({
      patterns: [pattern],
      refusal:
        'The replay set of the station is still in use by search search_1.',
    });

    await refusing.service.fillSlots(CHECKS_LINE.id);

    const { service, asked, stored } = searchFiling({
      patterns: [present(refusing.stored.get(pattern.id.value))],
    });

    await service.stationReleased(
      CHECKS_LINE.id,
      StationId.of('station_other'),
    );
    expect(asked).toEqual([]);

    await service.stationReleased(CHECKS_LINE.id, pattern.searchedStation);
    expect(asked.map((each) => each.patternId)).toEqual([pattern.id]);
    expect(stored.get(pattern.id.value)?.state).toBe('fixing');
  });

  it.each([
    {
      why: 'its line changed',
      fill: (service: PatternFiling, _at: StationId, stopping: AbortSignal) =>
        service.lineChanged(CHECKS_LINE.id, stopping),
    },
    {
      why: 'a replay let go of its station’s replay set',
      fill: (service: PatternFiling, at: StationId, stopping: AbortSignal) =>
        service.stationReleased(CHECKS_LINE.id, at, stopping),
    },
  ])(
    'leaves the search it asks for again because $why once the process stops',
    async ({ fill }) => {
      const pattern = missingBash();
      const refusing = searchFiling({
        patterns: [pattern],
        refusal: 'The station took the most requested tests for today.',
      });

      await refusing.service.fillSlots(CHECKS_LINE.id);

      const stopping = new AbortController();
      const { service, asked, filed } = searchFiling({
        patterns: [present(refusing.stored.get(pattern.id.value))],
        answering: () => {
          stopping.abort();
          return new Promise<void>(() => {});
        },
      });

      await fill(service, pattern.searchedStation, stopping.signal);

      expect([asked.length, filed.length]).toEqual([1, 0]);
    },
  );

  it.each<{
    why: string;
    refusedBefore: boolean;
    react: (
      reactions: PatternReactions,
      at: Pattern,
      stopping?: AbortSignal,
    ) => Promise<void>;
  }>([
    {
      why: 'a freed slot',
      refusedBefore: false,
      react: (reactions, at, stopping) =>
        reactions.onSlotsMayFill(
          new PatternSlotFreed(at.id, at.lineId),
          stopping,
        ),
    },
    {
      why: 'a changed line',
      refusedBefore: true,
      react: (reactions, at, stopping) =>
        reactions.onLineChanged(at.lineId, stopping),
    },
    {
      why: 'a released replay set',
      refusedBefore: true,
      react: (reactions, at, stopping) =>
        reactions.onReplayLetGoOfSet(at.lineId, at.searchedStation, stopping),
    },
    {
      why: 'changed search terms of a workspace',
      refusedBefore: true,
      react: (reactions, at, stopping) =>
        reactions.onSearchTermsChanged(
          { workspaceId: at.workspaceId },
          stopping,
        ),
    },
  ])(
    'asks for every search that $why was to ask for when the event is delivered again after a stop',
    async ({ refusedBefore, react }) => {
      const waiting = ['read', 'grep', 'glob'].map((tool) =>
        toolPattern(
          tool,
          `<tool_use_error>Error: No such tool available: ${tool}. Tool names are case-sensitive.</tool_use_error>`,
        ),
      );
      const refusal = 'The station took the most requested tests for today.';
      const before = searchFiling({ patterns: waiting, refusal });

      if (refusedBefore) {
        await before.service.fillSlots(CHECKS_LINE.id);
      }

      const stopping = new AbortController();
      const answers = [
        () => {
          stopping.abort();
          return new Promise<void>(() => {});
        },
      ];
      const { service, asked, clock } = searchFiling({
        patterns: [...before.stored.values()],
        refusal,
        answering: async () => answers.shift()?.(),
      });
      const reactions = new PatternReactions(
        partial<PatternNoticesPort>({}),
        service,
        partial<WorkPort>({}),
        partial<LinesPort>({}),
        partial<FixChecksPort>({}),
        partial<PatternRepository>({}),
        partial<RoutesPort>({}),
        partial<OutsideChanges>({ lineChanged: async () => {} }),
        partial<LoggerPort>({}),
      );
      const at = present(waiting[0]);

      const left = await react(reactions, at, stopping.signal).catch(
        (error: unknown) => error,
      );

      if (!(left instanceof LeftAtStopError)) {
        throw new Error('the reaction did not say that it left its work');
      }

      expect(asked).toHaveLength(1);

      clock.at = new Date(NOW.getTime() + left.againAfterMs);
      await react(reactions, at);

      expect(
        asked
          .slice(1)
          .map((each) => each.patternId.value)
          .sort(),
      ).toEqual(waiting.map((each) => each.id.value).sort());
    },
  );

  it('does not ask again for a search whose ask failed when search terms change, so a failing line does not hold up the others', async () => {
    const pattern = missingBash();
    const { service, asked } = searchFiling({
      patterns: [pattern],
      failure: new Error('station unreachable'),
    });

    await expect(service.fillSlots(CHECKS_LINE.id)).rejects.toThrow(
      'station unreachable',
    );
    await service.refusalsAskedAgain({ workspaceId: CHECKS_LINE.workspaceId });

    expect(asked).toHaveLength(1);
  });

  it('asks again at once for a search a station refused while its last search had no result, once a search of the workspace settles (R11 row 4)', async () => {
    const pattern = missingBash();
    const refusing = searchFiling({
      patterns: [pattern],
      refusal: 'The last search of the station has not given its result yet.',
    });

    await refusing.service.fillSlots(CHECKS_LINE.id);

    const { service, asked, stored } = searchFiling({
      patterns: [present(refusing.stored.get(pattern.id.value))],
    });

    await service.refusalsAskedAgain({
      workspaceId: WorkspaceId.of('ws_other'),
    });
    expect(asked).toEqual([]);

    await service.refusalsAskedAgain({ workspaceId: CHECKS_LINE.workspaceId });
    expect(asked.map((each) => each.patternId)).toEqual([pattern.id]);
    expect(stored.get(pattern.id.value)?.state).toBe('fixing');
  });

  it('keeps a refusal that still holds, with the station’s fresh reason, time and retry, when it is asked again after a search settles', async () => {
    const pattern = missingBash();
    const refusing = searchFiling({
      patterns: [pattern],
      refusal: 'The last search of the station has not given its result yet.',
    });

    await refusing.service.fillSlots(CHECKS_LINE.id);

    const { service, stored, clock } = searchFiling({
      patterns: [present(refusing.stored.get(pattern.id.value))],
      refusal: 'The station took the most requested tests for today.',
    });
    clock.at = new Date(NOW.getTime() + 60_000);

    await service.refusalsAskedAgain({ workspaceId: CHECKS_LINE.workspaceId });

    expect(stored.get(pattern.id.value)?.searchRefusal).toEqual({
      at: clock.at,
      reason: 'The station took the most requested tests for today.',
      retryAt: new Date(NOW.getTime() + 60 * 60_000),
    });
  });

  it('asks again at once for a search refused by sizing once what it is decided on changes at its station or line, not at another station (R11-P3-27)', async () => {
    const pattern = missingBash();
    const refusing = searchFiling({
      patterns: [pattern],
      refusal:
        "This search needs 171.00 USD, but the line's searches have 103.26 USD of 150.00 USD monthly_ceiling left until 2027-02-01; set monthly_ceiling to at least 217.74 USD.",
    });

    await refusing.service.fillSlots(CHECKS_LINE.id);

    const { service, asked } = searchFiling({
      patterns: [present(refusing.stored.get(pattern.id.value))],
    });

    await service.refusalsAskedAgain({
      lineId: CHECKS_LINE.id,
      stationId: StationId.of('station_other'),
    });
    expect(asked).toEqual([]);

    await service.refusalsAskedAgain({
      lineId: CHECKS_LINE.id,
      stationId: pattern.searchedStation,
    });
    expect(asked.map((each) => each.patternId)).toEqual([pattern.id]);
  });

  it('leaves a pattern whose search ended without a change to the team', async () => {
    const ended = searched(missingBash()).searchEnded('nothing better', NOW);
    const { service, asked } = searchFiling({ patterns: [ended] });

    await service.fillSlots(CHECKS_LINE.id);

    expect(asked).toEqual([]);
  });

  it('searches again by itself, and says why, once searches compare on another signal than its search with a verdict did (DOP-33)', async () => {
    const endedAt = new Date(NOW.getTime() - 25 * 60 * 60_000);
    const ended = aSearchedPattern('pattern_runbook', endedAt).searchEnded(
      'nothing better',
      endedAt,
      'team',
      ON_STATION_SUCCESS,
    );
    const { service, asked, stored } = searchFiling({ patterns: [ended] });

    await service.fillSlots(CHECKS_LINE.id);

    const again = present(stored.get('pattern_runbook'));

    expect(asked.map((each) => each.evidence?.claim)).toEqual([
      expect.stringContaining('Agents polish out of order') as unknown,
    ]);
    expect(again.state).toBe('fixing');
    expect(
      again.pullEvents().filter((each) => each instanceof PatternSearchedAgain),
    ).toEqual([
      new PatternSearchedAgain(
        again.id,
        again.workspaceId,
        again.teamId,
        again.lineId,
        StationId.of('station_build'),
        { kind: 'signal', from: 'success', to: 'judged-claim' },
        endedAt,
        NOW,
      ),
    ]);
  });

  it('has no task to show or to change for a station pattern, which goes to a search', async () => {
    const pattern = missingBash();
    const { service, asked, stored } = searchFiling({ patterns: [pattern] });

    await expect(service.draft(pattern.id)).rejects.toThrow(
      PatternNotRoutableError,
    );

    for (const changed of [
      { title: 'Call Bash' },
      { description: 'Call Bash, not bash.' },
      { stationId: BUILD.id },
    ]) {
      await expect(
        service.file(pattern.id, UserId.of('user_1'), {
          title: null,
          description: null,
          stationId: null,
          ...changed,
        }),
      ).rejects.toThrow('only a task can be changed before it is filed');
    }
    expect(asked).toEqual([]);
    expect(stored.get(pattern.id.value)).toBe(pattern);
  });

  it('still needs a person to file a station pattern by hand', async () => {
    const pattern = missingBash();
    const { service, asked } = searchFiling({ patterns: [pattern] });

    await expect(service.file(pattern.id, null)).rejects.toThrow(
      'a station search needs a person to ask for it',
    );
    expect(asked).toEqual([]);
  });
});

describe('filing patterns linked by their evidence (R7-7)', () => {
  const TASKS = ['task_a', 'task_b', 'task_c', 'task_d'];
  const REASON = 'Same failing command, bash, on the same tasks';
  const linkedPair = () => {
    const lead = aToolCallPattern({
      id: 'pattern_failing',
      detector: 'failing-tool-call',
      command: 'bash',
      tasks: TASKS,
      at: NOW,
    });
    const follower = aToolCallPattern({
      id: 'pattern_loop',
      detector: 'retry-loop',
      command: 'bash',
      tasks: TASKS,
      at: NOW,
    }).linkedTo(lead, REASON, NOW);

    return { lead, follower };
  };

  it('files the lead and the pattern linked to it into one task, with both their evidence in the brief', async () => {
    const { lead, follower } = linkedPair();
    const { service, filed, stored } = checksFiling({
      patterns: [lead, follower],
    });

    await service.file(lead.id, UserId.of('user_1'));

    expect(filed).toHaveLength(1);
    expect(filed[0].description).toContain('## The same cause, also seen as');
    expect(filed[0].description).toContain(`Linked: ${REASON}.`);
    expect(filed[0].description).toContain(follower.summary);
    expect(
      [...stored.values()].map((each) => [each.state, each.fixedIn?.value]),
    ).toEqual([
      ['filed', 'task_fix_1'],
      ['filed', 'task_fix_1'],
    ]);
  });

  it('files the whole link when a person files the linked pattern', async () => {
    const { lead, follower } = linkedPair();
    const { service, filed, stored } = checksFiling({
      patterns: [lead, follower],
    });

    const after = await service.file(follower.id, UserId.of('user_1'));

    expect(filed).toHaveLength(1);
    expect(filed[0].title).toContain(lead.summary);
    expect(after.fixedIn?.value).toBe('task_fix_1');
    expect(stored.get(lead.id.value)?.fixedIn?.value).toBe('task_fix_1');
  });

  it('files no task when the lead it is linked to cannot be filed yet, and says why', async () => {
    const lead = aToolCallPattern({
      id: 'pattern_failing',
      detector: 'failing-tool-call',
      command: 'bash',
      tasks: TASKS,
      at: NOW,
      surfaces: false,
    });
    const follower = linkedPair().follower.linkedTo(lead, REASON, NOW);
    const { service, filed, stored } = checksFiling({
      patterns: [lead, follower],
    });

    await expect(
      service.file(follower.id, UserId.of('user_1')),
    ).rejects.toThrow(
      'is filed only once it surfaced, and this one is watching',
    );
    expect(filed).toEqual([]);
    expect([...stored.values()]).toEqual([lead, follower]);
  });

  it('files a linked pattern into the task its lead was filed to', async () => {
    const { lead, follower } = linkedPair();
    const inTask = lead.filed(
      { kind: 'task', taskId: TaskId.of('task_of_lead') },
      NOW,
    );
    const { service, filed, stored } = checksFiling({
      patterns: [inTask, follower.linkedTo(inTask, REASON, NOW)],
    });

    const after = await service.file(follower.id, UserId.of('user_1'));

    expect(filed).toEqual([]);
    expect([after.state, after.fixedIn?.value]).toEqual([
      'filed',
      'task_of_lead',
    ]);
    expect(stored.get(follower.id.value)).toBe(after);
  });

  it('shows the linked pattern in the task it would file, from either of the two', async () => {
    const { lead, follower } = linkedPair();
    const { service } = checksFiling({ patterns: [lead, follower] });

    for (const each of [lead, follower]) {
      const draft = await service.draft(each.id);

      expect(draft.title).toContain(lead.summary);
      expect(draft.description).toContain(follower.summary);
    }
  });

  it('fills one slot with the link, never the linked pattern on its own', async () => {
    const { lead, follower } = linkedPair();
    const { service, filed, stored } = checksFiling({
      patterns: [lead, follower],
      line: { ...CHECKS_LINE, files: true, maxOpen: 2 },
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(filed).toHaveLength(1);
    expect([...stored.values()].every((each) => each.state === 'filed')).toBe(
      true,
    );
  });
});

describe('the station of a search while a pattern’s corrections move (R8-22)', () => {
  const corrected = (
    pattern: Pattern,
    stationId: StationId,
    count: number,
  ): Pattern =>
    Array.from({ length: count }, (_, nth) => ({
      correctionId: CorrectionId.of(
        `corr_${stationId.value}_${pattern.members.length + nth}`,
      ),
      taskId: TaskId.of(`task_${nth}`),
      stationId,
      at: NOW,
      by: 'person' as const,
      revert: false,
    })).reduce((found, each) => found.joined(each, true), pattern);
  const atBuild = (): Pattern =>
    corrected(
      Pattern.ofCorrection({
        id: PatternId.of('pattern_corrected'),
        workspaceId: CHECKS_LINE.workspaceId,
        teamId: CHECKS_LINE.teamId,
        lineId: CHECKS_LINE.id,
        key: 'null-checks',
        summary: 'Agents leave out the null checks',
        type: 'station',
        member: {
          correctionId: CorrectionId.of('corr_first'),
          taskId: TaskId.of('task_3'),
          stationId: BUILD.id,
          at: NOW,
          by: 'person',
          revert: false,
        },
        surfaces: true,
      }),
      BUILD.id,
      3,
    );
  const toReview = (pattern: Pattern): Pattern =>
    pattern.id.value === 'pattern_corrected' && pattern.members.length === 4
      ? corrected(pattern, REVIEW.id, 5)
      : pattern;

  it('is the one the search was asked for at, though most corrections are elsewhere once it is filed', async () => {
    const pattern = atBuild();
    const { service, asked } = searchFiling({
      patterns: [pattern],
      whileAsked: toReview,
    });

    const filed = await service.file(pattern.id, UserId.of('user_1'));

    expect(asked[0].stationId).toEqual(BUILD.id);
    expect(filed.state).toBe('fixing');
    expect(filed.mainStation).toEqual(REVIEW.id);
    expect(filed.searchedStation).toEqual(BUILD.id);
  });

  it.each([
    ['refuses', { refusal: 'Not now', failure: undefined }],
    ['fails', { refusal: undefined, failure: new Error('no answer') }],
  ])(
    'stays the one of the search before when the station %s the next one',
    async (_how, answer) => {
      const ended = toReview(
        searched(atBuild()).searchEnded('No change was better', NOW),
      );
      const { service, asked, stored } = searchFiling({
        patterns: [ended],
        ...answer,
      });

      await expect(service.file(ended.id, UserId.of('user_1'))).rejects.toThrow(
        answer.refusal ?? answer.failure.message,
      );

      expect(asked[0].stationId).toEqual(REVIEW.id);
      expect(stored.get(ended.id.value)?.searchedStation).toEqual(BUILD.id);
    },
  );

  it('is not kept from an ask that was cut off, once the station refuses the next one', async () => {
    const cutOff = toReview(
      searched(atBuild()).searchEnded('No change was better', NOW),
    ).claimedForSearch(NOW);
    const { service, stored, clock } = searchFiling({
      patterns: [cutOff],
      refusal: 'Not now',
    });

    clock.at = new Date(NOW.getTime() + SEARCH_CLAIM_MS);

    await expect(service.file(cutOff.id, UserId.of('user_1'))).rejects.toThrow(
      'Not now',
    );

    expect(cutOff.keptSearchStation).toEqual(REVIEW.id);
    expect(stored.get(cutOff.id.value)?.keptSearchStation).toBeNull();
  });

  it('leaves out a linked pattern whose corrections moved to another station meanwhile, and asks its own search there at the next filling', async () => {
    const lead = aToolCallPattern({
      id: 'pattern_loop',
      detector: 'retry-loop',
      command: 'bash',
      station: BUILD.id.value,
      tasks: ['task_0', 'task_1', 'task_2', 'task_3'],
      at: NOW,
      place: {
        workspaceId: CHECKS_LINE.workspaceId,
        teamId: CHECKS_LINE.teamId,
        lineId: CHECKS_LINE.id,
      },
      promptAsks: 'Run the docs lint again until it passes.',
    });
    const { service, asked, stored } = searchFiling({
      patterns: [
        lead,
        atBuild().linkedTo(lead, 'Seen on the same 4 tasks', NOW),
      ],
      line: { maxOpen: 2, searchMaxOpen: 2 },
      whileAsked: toReview,
      links: true,
    });
    const ask = () =>
      asked.map((each) => [each.patternId.value, each.stationId.value]);

    await service.file(lead.id, UserId.of('user_1'));

    expect(asked[0].hypothesis).toContain('Agents leave out the null checks');
    expect(ask()).toEqual([['pattern_loop', BUILD.id.value]]);
    expect(stored.get('pattern_loop')?.state).toBe('fixing');
    expect(stored.get('pattern_corrected')?.state).toBe('surfaced');

    await service.fillSlots(CHECKS_LINE.id);

    expect(ask()).toEqual([
      ['pattern_loop', BUILD.id.value],
      ['pattern_corrected', REVIEW.id.value],
    ]);
    expect(stored.get('pattern_corrected')).toMatchObject({
      state: 'fixing',
      link: null,
      searchedStation: REVIEW.id,
    });
  });
});

describe('what a pattern of corrections takes with it when it is filed', () => {
  const PERSON = UserId.of('user_1');
  const of = (type: 'process' | 'station' | 'codebase', id = 'pattern_said') =>
    ['task_a', 'task_b'].reduce(
      (pattern, task, nth) =>
        pattern.joined(
          {
            correctionId: CorrectionId.of(`corr_${nth + 2}`),
            taskId: TaskId.of(task),
            stationId: BUILD.id,
            at: NOW,
            by: 'person',
            revert: false,
          },
          true,
        ),
      Pattern.ofCorrection({
        id: PatternId.of(id),
        workspaceId: CHECKS_LINE.workspaceId,
        teamId: CHECKS_LINE.teamId,
        lineId: CHECKS_LINE.id,
        key: 'missing-null-check',
        summary: 'Agents forget the null check on optional settings',
        type,
        member: {
          correctionId: CorrectionId.of('corr_1'),
          taskId: TaskId.of('task_a'),
          stationId: BUILD.id,
          at: NOW,
          by: 'person',
          revert: false,
        },
        surfaces: true,
      }),
    );
  const said = (id: string, task: string, notePosition: number | null) =>
    Correction.noted({
      id: CorrectionId.of(id),
      workspaceId: CHECKS_LINE.workspaceId,
      teamId: CHECKS_LINE.teamId,
      lineId: CHECKS_LINE.id,
      stationId: BUILD.id,
      taskId: TaskId.of(task),
      runId: RunId.of(`run_of_${id}`),
      source: 'message',
      key: `note:${id}`,
      text: `Null check the setting of ${id}`,
      place: null,
      pair: null,
      reviewedHead: null,
      notePosition,
      author: null,
      at: NOW,
    });
  const SAID = [
    said('corr_1', 'task_a', 4),
    said('corr_2', 'task_a', 7),
    said('corr_3', 'task_b', null),
    said('corr_other', 'task_b', 9),
  ];
  const stored =
    (corrections: readonly Correction[] = SAID): CorrectionRepository['find'] =>
    async (ids) =>
      corrections.filter((each) => ids.some((id) => id.equals(each.id)));

  it('proposes a memory in the words of the pattern, citing what a person said on the last task where one did', async () => {
    const pattern = of('process');
    const remembered: MemoryRoute[] = [];
    const { service, stored: after } = watchedFiling(
      [pattern],
      [],
      CHECKS_LINE,
      [],
      {
        corrections: stored(),
        routes: {
          remember: async (route) => {
            remembered.push(route);

            return 'memory_proposed';
          },
        },
      },
    );

    const filed = await service.file(pattern.id, PERSON);

    expect(remembered).toEqual([
      {
        workspaceId: CHECKS_LINE.workspaceId,
        teamId: CHECKS_LINE.teamId,
        lineId: CHECKS_LINE.id,
        taskId: TaskId.of('task_a'),
        runId: RunId.of('run_of_corr_2'),
        cites: { from: 'person', notes: [4, 7] },
        body: 'Agents forget the null check on optional settings',
      },
    ]);
    expect(filed.route).toEqual({
      kind: 'memory',
      proposalId: 'memory_proposed',
    });
    expect(after.get(pattern.id.value)).toBe(filed);
  });

  it('cites only what a person said on the task it names, though they said it on another too', async () => {
    const pattern = of('process');
    const remembered: MemoryRoute[] = [];
    const { service } = watchedFiling([pattern], [], CHECKS_LINE, [], {
      corrections: stored([...SAID.slice(0, 2), said('corr_3', 'task_b', 5)]),
      routes: {
        remember: async (route) => {
          remembered.push(route);

          return 'memory_proposed';
        },
      },
    });

    await service.file(pattern.id, PERSON);

    expect(remembered).toMatchObject([
      {
        taskId: TaskId.of('task_b'),
        runId: RunId.of('run_of_corr_3'),
        cites: { from: 'person', notes: [5] },
      },
    ]);
  });

  it('proposes no memory when no person said it on a task', async () => {
    const pattern = of('process');
    const { service, stored: after } = watchedFiling(
      [pattern],
      [],
      CHECKS_LINE,
      [],
      { corrections: stored(SAID.slice(2)) },
    );

    await expect(service.file(pattern.id, PERSON)).rejects.toThrow(
      'a memory cites a person’s message, and none of its corrections is one',
    );
    expect(after.get(pattern.id.value)).toBe(pattern);
  });

  it('asks the search in its own workspace, team and line, with the runs its corrections fault', async () => {
    const pattern = of('station');
    const asked: SearchRoute[] = [];
    const { service } = watchedFiling([pattern], [], CHECKS_LINE, [], {
      corrections: stored(
        SAID.map(({ id, runId, taskId }) =>
          partial<Correction>({
            id,
            runId,
            taskId,
            faultsItsRun: id.value !== 'corr_2',
          }),
        ),
      ),
      routes: {
        search: async (route) => {
          asked.push(route);

          return { outcome: 'requested' };
        },
      },
    });

    await service.file(pattern.id, PERSON);

    expect(asked).toMatchObject([
      {
        patternId: pattern.id,
        workspaceId: CHECKS_LINE.workspaceId,
        teamId: CHECKS_LINE.teamId,
        lineId: CHECKS_LINE.id,
        stationId: BUILD.id,
        requester: PERSON,
      },
    ]);
    expect(asked[0].evidence?.runs).toEqual(
      ['corr_1', 'corr_3'].map((id) => ({
        runId: RunId.of(`run_of_${id}`),
        taskId: TaskId.of(id === 'corr_3' ? 'task_b' : 'task_a'),
      })),
    );
    expect(asked[0].evidence?.recent).toEqual({ tasks: 2, days: 1 });
  });

  const task = async (taskId: TaskId) =>
    partial<CorrectedTask>({
      id: taskId,
      title: `The title of ${taskId.value}`,
    });
  const lesson = present(aLesson().visible);

  it('files a task that names each correction and its task, the lessons, and the check the agent runs', async () => {
    const pattern = of('codebase');
    const { service, filed } = watchedFiling([pattern], [], CHECKS_LINE, [], {
      corrections: stored(),
      task,
      lessons: async () => [lesson],
    });

    await service.file(pattern.id, PERSON);

    expect(filed[0].agentCommands).toEqual(MAINTENANCE_AGENT_COMMANDS);

    for (const text of [
      'Null check the setting of corr_1',
      'The title of task_a',
      'The title of task_b',
      lesson.text,
    ]) {
      expect(filed[0].description).toContain(text);
    }
    expect(filed[0].description).not.toContain('corr_other');
  });

  it('tells the task of a pattern from the runs what the corrections linked to it say', async () => {
    const lead = checksPattern();
    const follower = of('codebase').linkedTo(lead, 'Seen on 3 tasks', NOW);
    const { service, filed } = watchedFiling(
      [lead, follower],
      [],
      CHECKS_LINE,
      [],
      { corrections: stored(), task, lessons: async () => [lesson] },
    );

    await service.file(lead.id, PERSON);

    expect(filed[0].agentCommands).toEqual(MAINTENANCE_AGENT_COMMANDS);

    for (const text of [
      follower.summary,
      'Linked: Seen on 3 tasks.',
      'Null check the setting of corr_1',
      'The title of task_a',
      lesson.text,
    ]) {
      expect(filed[0].description).toContain(text);
    }
    expect(filed[0].description).not.toContain('corr_other');
  });
});

describe('filing a pattern about a memory that does not help', () => {
  const unhelpful = Pattern.ofFinding({
    id: PatternId.of('pattern_memory'),
    workspaceId: CHECKS_LINE.workspaceId,
    teamId: CHECKS_LINE.teamId,
    lineId: CHECKS_LINE.id,
    finding: UsageFinding.found({
      detector: 'ineffective-memory',
      stationId: BUILD.id,
      subject: 'revision_1',
      summary: 'The memory pnpm-in-web does not help runs at Implementation',
      proposal: null,
      measure: { value: 40, threshold: 40, unit: 'runs', currency: null },
      runs: 40,
      tasks: 3,
      from: NOW,
      to: NOW,
      agentFingerprint: null,
      facts: [],
      examples: [],
      namedTasks: [],
    }),
    now: NOW,
    surfaces: true,
  });
  const retiring = (outcome: RetirementOutcome) => {
    const retired: RetirementRoute[] = [];

    return {
      retired,
      ...watchedFiling([unhelpful], [], CHECKS_LINE, [], {
        routes: {
          retire: async (route) => {
            retired.push(route);

            return outcome;
          },
        },
      }),
    };
  };

  it('proposes to retire that memory, saying what the runs show', async () => {
    const { service, retired, stored } = retiring({
      outcome: 'proposed',
      retirementId: 'retirement_1',
    });

    const filed = await service.file(unhelpful.id, UserId.of('user_1'));

    expect(retired).toEqual([
      {
        workspaceId: CHECKS_LINE.workspaceId,
        teamId: CHECKS_LINE.teamId,
        revisionId: 'revision_1',
        reason: 'The memory pnpm-in-web does not help runs at Implementation.',
      },
    ]);
    expect(filed.route).toEqual({
      kind: 'memory-change',
      revisionId: 'revision_1',
      retirementId: 'retirement_1',
    });
    expect(stored.get(unhelpful.id.value)).toBe(filed);
  });

  it('leaves the pattern waiting, and says why, when the memory cannot be retired', async () => {
    const { service, stored } = retiring({
      outcome: 'refused',
      reason: 'The memory was retired already.',
    });

    await expect(
      service.file(unhelpful.id, UserId.of('user_1')),
    ).rejects.toThrow('The memory was retired already.');
    expect(stored.get(unhelpful.id.value)).toBe(unhelpful);
  });
});

describe('filing linked patterns to one station search (R9)', () => {
  const TASKS = ['task_a', 'task_b', 'task_c', 'task_d'];
  const REASON = 'Same failing command, bash, on the same tasks';
  const place = {
    workspaceId: CHECKS_LINE.workspaceId,
    teamId: CHECKS_LINE.teamId,
    lineId: CHECKS_LINE.id,
  };
  // The station prompt makes the loop: it goes to a search, and the failing call, from the code, goes with it.
  const linkedAcrossRoutes = () => {
    const lead = aToolCallPattern({
      id: 'pattern_loop',
      detector: 'retry-loop',
      command: 'bash',
      station: BUILD.id.value,
      tasks: TASKS,
      at: NOW,
      place,
      promptAsks: 'Run the docs lint again until it passes.',
    });
    const follower = aToolCallPattern({
      id: 'pattern_failing',
      detector: 'failing-tool-call',
      command: 'bash',
      station: BUILD.id.value,
      tasks: TASKS,
      at: NOW,
      place,
    }).linkedTo(lead, REASON, NOW);

    return { lead, follower };
  };

  it('asks one search for the link when a person files the pattern from the code, with both in what it is asked', async () => {
    const { lead, follower } = linkedAcrossRoutes();
    const { service, asked, filed, stored } = searchFiling({
      patterns: [lead, follower],
    });

    const after = await service.file(follower.id, UserId.of('user_1'));

    expect(filed).toEqual([]);
    expect(asked).toHaveLength(1);
    expect(asked[0].patternId.equals(lead.id)).toBe(true);
    expect(asked[0].hypothesis).toContain(follower.summary);
    expect(asked[0].hypothesis).toContain(`linked: ${REASON}`);
    expect(after.searchAsk.equals(lead.id)).toBe(true);
    expect(
      [...stored.values()].map((each) => [
        each.id.value,
        each.state,
        each.searchAsk.value,
      ]),
    ).toEqual([
      ['pattern_loop', 'fixing', 'pattern_loop'],
      ['pattern_failing', 'fixing', 'pattern_loop'],
    ]);
  });

  it('files nothing when the station refuses the search, and says the search cannot start (R10-8)', async () => {
    const { lead, follower } = linkedAcrossRoutes();
    const { service, stored } = searchFiling({
      patterns: [lead, follower],
      refusal: 'The monthly ceiling of the line is spent.',
    });

    await expect(
      service.file(follower.id, UserId.of('user_1')),
    ).rejects.toThrow(
      'The station search cannot start: The monthly ceiling of the line is spent.',
    );
    expect(
      [...stored.values()].map((each) => [each.state, each.searchClaimedAt]),
    ).toEqual([
      ['surfaced', null],
      ['surfaced', null],
    ]);
  });

  it('has a linked pattern join the search its lead already asked for', async () => {
    const { lead, follower } = linkedAcrossRoutes();
    const searching = searched(lead);
    const { service, asked, stored } = searchFiling({
      patterns: [searching, follower.linkedTo(searching, REASON, NOW)],
    });

    const after = await service.file(follower.id, UserId.of('user_1'));

    expect(asked).toEqual([]);
    expect(stored.get(follower.id.value)).toBe(after);
    expect(after.state).toBe('fixing');
    expect(after.searchAsk.equals(lead.id)).toBe(true);
  });

  it('says so when the search that runs does not take a linked pattern still watched', async () => {
    const searching = searched(linkedAcrossRoutes().lead);
    const watched = watchedCorrections().linkedTo(searching, REASON, NOW);
    const { service, asked, stored } = searchFiling({
      patterns: [searching, watched],
    });

    await expect(service.file(watched.id, UserId.of('user_1'))).rejects.toThrow(
      'only while it waits for the team',
    );
    expect(asked).toEqual([]);
    expect(stored.get(watched.id.value)).toBe(watched);
  });

  it('says so when a person unlinked the pattern while its search was asked for, which left it out', async () => {
    const { lead, follower } = linkedAcrossRoutes();
    const { service, stored } = searchFiling({
      patterns: [lead, follower],
      whileAsked: (each) =>
        each.id.equals(follower.id) ? each.unlinked() : each,
    });

    await expect(
      service.file(follower.id, UserId.of('user_1')),
    ).rejects.toThrow('that search left this one out');
    expect([...stored.values()].map((each) => each.state)).toEqual([
      'fixing',
      'surfaced',
    ]);
  });

  it('leaves out a pattern linked only after the search was asked for, which was not told of it', async () => {
    const { lead, follower } = linkedAcrossRoutes();
    const late = aToolCallPattern({
      id: 'pattern_late',
      detector: 'failing-tool-call',
      command: 'bash',
      station: BUILD.id.value,
      tasks: TASKS,
      at: NOW,
      place,
    });
    const { service, asked, stored } = searchFiling({
      patterns: [lead, follower, late],
      whileAsked: (each) =>
        each.id.equals(late.id) ? each.linkedTo(lead, REASON, NOW) : each,
    });

    await service.file(lead.id, UserId.of('user_1'));

    expect(asked).toHaveLength(1);
    expect(stored.get(late.id.value)?.link?.to).toEqual(lead.id);
    expect(
      [...stored.values()].map((each) => [each.id.value, each.state]),
    ).toEqual([
      ['pattern_loop', 'fixing'],
      ['pattern_failing', 'fixing'],
      ['pattern_late', 'surfaced'],
    ]);
  });

  it('fills one search slot with the link when the line searches by itself', async () => {
    const { lead, follower } = linkedAcrossRoutes();
    const { service, asked, stored } = searchFiling({
      patterns: [lead, follower],
      line: { maxOpen: 2, searchMaxOpen: 1 },
    });

    await service.fillSlots(CHECKS_LINE.id);

    expect(asked.map((each) => each.patternId.value)).toEqual(['pattern_loop']);
    expect([...stored.values()].map((each) => each.state)).toEqual([
      'fixing',
      'fixing',
    ]);
  });
});
