import { randomUUID } from 'node:crypto';

import {
  FIX_CHANGES,
  type FixChangesPort,
} from '@maintenance/application/ports/fix-changes.port';
import {
  FIX_CHECKS,
  type FixCheck,
  type FixChecksPort,
} from '@maintenance/application/ports/fix-checks.port';
import {
  LINES,
  type LinesPort,
  type MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import {
  type CorrectedTask,
  WORK,
  type WorkPort,
} from '@maintenance/application/ports/work.port';
import { FixProofs } from '@maintenance/application/services/fix-proofs.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import type { ChangedFile } from '@maintenance/domain/value-objects/config-source';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { HistoryCheck } from '@maintenance/domain/value-objects/history-check';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { eventually } from './support/eventually';
import { type CreatedTeam, createTeam } from './support/team';

const REPOSITORY = 'acme/api';

const CHECKED = '3f9c2a1b7d4e5f60718293a4b5c6d7e8f9012345';

const PUSHED = '0123456789abcdef0123456789abcdef01234567';

const tasks = new Map<string, CorrectedTask>();

const withPullRequest = new Map<string, TaskId>();

const notes: { taskId: string; text: string }[] = [];

const work = partial<WorkPort>({
  taskNames: async () => new Map(),
  task: async (taskId) => tasks.get(taskId.value) ?? null,
  taskWithPullRequest: async (_workspaceId, pullRequest) =>
    withPullRequest.get(pullRequest) ?? null,
  note: async (taskId, text) => {
    notes.push({ taskId: taskId.value, text });
  },
});

const changed = new Map<string, readonly ChangedFile[]>();

const fixChanges: FixChangesPort = {
  changedIn: async (_workspaceId, pullRequest) => ({
    files: changed.get(pullRequest) ?? [],
    complete: true,
  }),
};

const heads = new Map<string, string>();

const published: { pullRequest: string; check: FixCheck }[] = [];

const fixChecks: FixChecksPort = {
  openHeadOf: async (_workspaceId, pullRequest) =>
    heads.get(pullRequest) ?? null,
  publish: async (_workspaceId, pullRequest, check) => {
    published.push({ pullRequest, check });
  },
};

let maintained: MaintainedLine | null = null;

const lines: LinesPort = {
  line: async (lineId) =>
    maintained?.id.equals(lineId) === true ? maintained : null,
  all: async () => (maintained ? [maintained] : []),
  countOfTeam: async () => 1,
};

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;
let patterns: PatternRepository;

// A pattern of three corrections, filed to a task whose pull request is open at the head the History check ran on.
const filedFix = async (): Promise<{
  pattern: Pattern;
  fixTask: TaskId;
  pullRequest: string;
}> => {
  const at = new Date();
  const id = randomUUID();
  const memberOf = (n: number, task: string) => ({
    correctionId: CorrectionId.of(`${id}_${n}`),
    taskId: TaskId.of(task),
    stationId: StationId.of('station_build'),
    at,
    by: 'person' as const,
    revert: false,
  });
  const fixTask = TaskId.of(randomUUID());
  const pullRequest = `https://github.com/${REPOSITORY}/pull/${Math.floor(Math.random() * 1_000_000)}`;
  const pattern = Pattern.ofCorrection({
    id: PatternId.of(id),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: team.line.id,
    key: `slow-fixtures-${id}`,
    summary: 'Slow test fixtures time out under load',
    type: 'codebase',
    member: memberOf(1, 'task_a'),
    surfaces: true,
  })
    .joined(memberOf(2, 'task_a'), true)
    .joined(memberOf(3, 'task_b'), true)
    .filed({ kind: 'task', taskId: fixTask }, at);

  await patterns.add(pattern);
  withPullRequest.set(pullRequest, fixTask);
  heads.set(pullRequest, CHECKED);
  tasks.set(fixTask.value, {
    id: fixTask,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: team.line.id,
    title: 'Make the slow fixtures fast',
    finishedAt: null,
    pullRequests: [{ url: pullRequest, merged: false, closed: false }],
  });

  return { pattern, fixTask, pullRequest };
};

const checked = async (
  pattern: Pattern,
  outcomes: readonly ('caught' | 'missed' | 'not-checkable')[],
): Promise<void> => {
  const stored = await patterns.find(pattern.id);

  if (!stored) {
    throw new Error(`no pattern ${pattern.id.value}`);
  }

  await patterns.save(
    stored.checked(
      HistoryCheck.of({
        command: 'npm test -- fixtures',
        at: new Date(),
        results: outcomes.map((outcome, at) => ({
          correctionId: CorrectionId.of(`${pattern.id.value}_${at + 1}`),
          outcome,
          paths: [],
          pathsOmitted: 0,
          by: 'person' as const,
        })),
        commits: [{ repository: REPOSITORY, commit: CHECKED }],
      }),
    ),
  );
};

const checksOn = (pullRequest: string) =>
  published.filter((each) => each.pullRequest === pullRequest);

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(WORK)
      .useValue(work)
      .overrideProvider(LINES)
      .useValue(lines)
      .overrideProvider(FIX_CHANGES)
      .useValue(fixChanges)
      .overrideProvider(FIX_CHECKS)
      .useValue(fixChecks),
  );
  db = app.get(DRIZZLE);
  patterns = app.get<PatternRepository>(PATTERNS);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `fix-proof-${randomUUID().slice(0, 8)}`,
  );
  maintained = {
    id: team.line.id,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    name: 'Default',
    repositories: [REPOSITORY],
    enabled: true,
    files: false,
    searches: false,
    maxOpen: 5,
    searchMaxOpen: 1,
    needsStation: false,
    stationWarning: null,
    stationDelivers: null,
    station: null,
    stations: [],
    source: { repository: REPOSITORY, path: 'spotlight/line-core.tf' },
  };
});

afterAll(async () => {
  await app.close();
});

describe('the check that a maintenance fix removes its cause', () => {
  it('passes the head the History check caught the pattern on, and fails a later push it did not run on', async () => {
    const { pattern, fixTask, pullRequest } = await filedFix();
    await checked(pattern, ['caught', 'caught', 'not-checkable']);

    await app.get(FixProofs).judgeTask(fixTask);

    const passed = await eventually(async () => checksOn(pullRequest)[0]);
    expect(passed.check).toMatchObject({
      name: 'Spotlight: fix removes the cause',
      head: CHECKED,
      conclusion: 'success',
      title: 'The History check catches the pattern on this commit',
    });
    expect((await patterns.find(pattern.id))?.historyCheck?.commits).toEqual([
      { repository: REPOSITORY, commit: CHECKED },
    ]);

    await app.get(FixProofs).pushed({
      workspaceId: team.workspaceId,
      pullRequest,
      head: PUSHED,
    });

    const failed = await eventually(async () => checksOn(pullRequest)[1]);
    expect(failed.check).toMatchObject({
      head: PUSHED,
      conclusion: 'failure',
      title: 'No History check ran on this commit',
    });
    expect(failed.check.summary).toContain('ran on 3f9c2a1, not on 0123456');
    await eventually(async () =>
      notes.some(
        (each) =>
          each.taskId === fixTask.value &&
          each.text.includes('No History check ran on this commit'),
      ),
    );

    const stored = await patterns.find(pattern.id);
    expect(stored?.fixProofs).toMatchObject([
      { pullRequest, head: PUSHED, proof: { kind: 'not-checked' } },
    ]);
  }, 60_000);

  it('never passes a check that could check no correction, and says a station config change is shown only once applied', async () => {
    const { pattern, fixTask, pullRequest } = await filedFix();
    changed.set(pullRequest, [
      {
        repository: REPOSITORY,
        path: 'spotlight/skills/core/fixtures/SKILL.md',
      },
    ]);
    await checked(pattern, ['not-checkable', 'not-checkable', 'not-checkable']);

    await app.get(FixProofs).judgeTask(fixTask);

    const shown = await eventually(async () => checksOn(pullRequest)[0]);
    expect(shown.check).toMatchObject({
      conclusion: 'neutral',
      title: 'Not shown: the History check could check no correction',
    });
    expect(shown.check.summary).toContain(
      'once a person applies the Terraform',
    );
  }, 60_000);
});
