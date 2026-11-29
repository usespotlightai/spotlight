import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { RoutesPort } from '@maintenance/application/ports/routes.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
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
          note: 'Sent back with no reason given',
        },
      ],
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
