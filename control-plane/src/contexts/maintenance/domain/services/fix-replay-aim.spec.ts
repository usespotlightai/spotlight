import {
  Pattern,
  RESOLVED_AFTER_MS,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aFiledPattern,
  aFixingPattern,
  aSurfacedPattern,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import {
  fixingTaskAt,
  fixReplayAimOf,
} from '@maintenance/domain/services/fix-replay-aim';
import { searchEvidenceOf } from '@maintenance/domain/services/search-evidence';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-06T12:00:00.000Z');

const BUILD = StationId.of('station_build');

const usagePattern = (detector: 'failing-tool-call' | 'unused-skill') =>
  Pattern.ofFinding({
    id: PatternId.of('pattern_usage'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    finding: UsageFinding.found({
      detector,
      stationId: BUILD,
      subject:
        detector === 'unused-skill'
          ? 'release-notes'
          : JSON.stringify(['bash', null, 'docs-lint: index busy']),
      summary: 'Implementation runs fail bash on 3 tasks in 14 days',
      proposal: null,
      measure: { value: 3, threshold: 3, unit: 'tasks', currency: null },
      runs: detector === 'unused-skill' ? 30 : 3,
      tasks: detector === 'unused-skill' ? 2 : 3,
      from: NOW,
      to: NOW,
      agentFingerprint: null,
      facts: [],
      examples:
        detector === 'unused-skill'
          ? []
          : [
              {
                runId: RunId.of('run_b'),
                taskId: TaskId.of('task_b'),
                beganAt: NOW,
                note: 'Failed',
                output: null,
                steps: [],
              },
            ],
      namedTasks: [
        { taskId: TaskId.of('task_a'), name: 'A' },
        { taskId: TaskId.of('task_b'), name: 'B' },
      ],
    }),
    now: NOW,
    surfaces: true,
  });

describe('the pattern a fix is replayed against (R7-5)', () => {
  it('finds the maintenance task still fixing the pattern at its station', () => {
    expect(fixingTaskAt(aFiledPattern('p', NOW), BUILD)).toEqual(
      TaskId.of('fix_p'),
    );
    expect(fixingTaskAt(aFixingPattern('p', NOW), BUILD)).toEqual(
      TaskId.of('fix_p'),
    );
  });

  it('finds none for a pattern not filed to a task, or resolved, or at another station', () => {
    expect(fixingTaskAt(aSurfacedPattern('p', NOW), BUILD)).toBeNull();
    // Its task fixed it, so a later pull request of that task is no fix of it.
    expect(
      fixingTaskAt(
        aFixingPattern('p', NOW).quiet(
          new Date(NOW.getTime() + RESOLVED_AFTER_MS),
        ),
        BUILD,
      ),
    ).toBeNull();
    expect(
      fixingTaskAt(aFiledPattern('p', NOW), StationId.of('station_review')),
    ).toBeNull();
  });

  it('aims a check at the pattern’s search evidence when replay can show it', () => {
    const pattern = usagePattern('failing-tool-call');

    expect(fixReplayAimOf(pattern, NOW, [])?.proof).toBe('replay');
    expect(fixReplayAimOf(pattern, NOW, [])).toEqual(
      searchEvidenceOf(pattern, NOW, []),
    );
  });

  it('aims at nothing for a pattern only a canary can prove', () => {
    const pattern = usagePattern('unused-skill');

    expect(searchEvidenceOf(pattern, NOW, [])?.proof).toBe('canary');
    expect(fixReplayAimOf(pattern, NOW, [])).toBeNull();
  });
});
