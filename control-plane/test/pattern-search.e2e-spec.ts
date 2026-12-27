import { randomUUID } from 'node:crypto';

import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { DrizzlePatternRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/pattern.repository';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { silentLogger } from './support/logger';

let database: TestDatabase;
let patterns: DrizzlePatternRepository;

beforeAll(async () => {
  database = await openDatabase('pattern_search');
  patterns = new DrizzlePatternRepository(
    new DrizzleContext(database.db),
    { dispatch: async () => {} },
    silentLogger,
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const DAY = 24 * 60 * 60 * 1000;

const NOW = new Date('2026-12-01T10:00:00.000Z');

const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY);

const placeOf = (team: TeamId, workspace: WorkspaceId) => ({
  id: PatternId.of(`pattern_${randomUUID()}`),
  workspaceId: workspace,
  teamId: team,
  lineId: LineId.of('line_1'),
});

const memberAt = (task: string, at: Date) => ({
  correctionId: CorrectionId.of(randomUUID()),
  taskId: TaskId.of(task),
  stationId: StationId.of('station_build'),
  at,
  by: 'person' as const,
  revert: false,
});

// Surfaced once corrections on two tasks back it, unless it only watches.
const ofCorrections = (
  team: TeamId,
  workspace: WorkspaceId,
  summary: string,
  at: Date,
  surfaces = true,
): Pattern =>
  Pattern.ofCorrection({
    ...placeOf(team, workspace),
    key: randomUUID(),
    summary,
    type: 'codebase',
    member: memberAt('task_1', new Date(at.getTime() - DAY)),
    surfaces,
  })
    .joined(memberAt('task_1', new Date(at.getTime() - DAY)), surfaces)
    .joined(memberAt('task_2', at), surfaces);

const ofUsage = (
  team: TeamId,
  workspace: WorkspaceId,
  summary: string,
  to: Date,
): Pattern =>
  Pattern.ofFinding({
    ...placeOf(team, workspace),
    finding: UsageFinding.found({
      detector: 'hand-off-bounce',
      stationId: StationId.of('station_build'),
      subject: `station_review_${randomUUID()}`,
      summary,
      proposal: 'Agree on what work must have before Review takes it',
      measure: {
        value: 3,
        threshold: 3,
        unit: 'tasks sent back',
        currency: null,
      },
      runs: 3,
      tasks: 3,
      from: new Date(to.getTime() - 3 * DAY),
      to,
      agentFingerprint: null,
      facts: [],
      examples: [
        {
          runId: RunId.of(randomUUID()),
          taskId: TaskId.of('task_1'),
          beganAt: to,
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

describe('searching the listed patterns of a team (e2e)', () => {
  it('finds the listed patterns whose summary holds each word, latest seen first, up to the limit', async () => {
    const team = TeamId.of(`team_${randomUUID()}`);
    const workspace = WorkspaceId.of(`ws_${randomUUID()}`);
    const older = ofCorrections(
      team,
      workspace,
      'Agents forget the NULL check on settings',
      daysAgo(3),
    );
    const newest = ofUsage(
      team,
      workspace,
      'Review sends back settings without a null check',
      daysAgo(1),
    );
    const middle = ofCorrections(
      team,
      workspace,
      'A null check on optional settings',
      daysAgo(2),
    );
    const oldest = ofCorrections(
      team,
      workspace,
      'Null settings again',
      daysAgo(4),
    );
    const watching = ofCorrections(
      team,
      workspace,
      'Null settings, still watching',
      daysAgo(0),
      false,
    );
    const elsewhere = ofCorrections(
      team,
      WorkspaceId.of(`ws_${randomUUID()}`),
      'Null settings in another workspace',
      daysAgo(0),
    );
    const otherTeam = ofCorrections(
      TeamId.of(`team_${randomUUID()}`),
      workspace,
      'Null settings on another team',
      daysAgo(0),
    );
    const unmatched = ofCorrections(
      team,
      workspace,
      'Deploys time out',
      daysAgo(0),
    );

    for (const each of [
      older,
      newest,
      middle,
      oldest,
      watching,
      elsewhere,
      otherTeam,
      unmatched,
    ]) {
      await patterns.add(each);
    }

    const found = async (search: string, limit = 10) =>
      (
        await patterns.listedMatching(
          team,
          workspace,
          SearchWords.of(search),
          limit,
        )
      ).map((each) => each.id.value);

    expect(watching.isListed).toBe(false);
    expect(older.isListed).toBe(true);
    expect(await found('settings NULL')).toEqual([
      newest.id.value,
      middle.id.value,
      older.id.value,
      oldest.id.value,
    ]);
    expect(await found('null settings', 2)).toEqual([
      newest.id.value,
      middle.id.value,
    ]);
    expect(await found('optional check')).toEqual([middle.id.value]);
    expect(await found('null deploys')).toEqual([]);
    expect(await found('100%')).toEqual([]);
  });
});
