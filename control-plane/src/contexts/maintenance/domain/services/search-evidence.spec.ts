import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { signalOfCode } from '@maintenance/domain/services/pattern-signal';
import { searchEvidenceOf } from '@maintenance/domain/services/search-evidence';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import {
  UsageFinding,
  type UsageFindingParts,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T12:00:00.000Z');

const STATION = StationId.of('station_build');

const ERROR =
  '<tool_use_error>Error: No such tool available: bash. Tool names are case-sensitive: call Bash instead.</tool_use_error>';

const PLACE = {
  id: PatternId.of('pattern_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
};

const found = (change: Partial<UsageFindingParts> = {}): Pattern =>
  Pattern.ofFinding({
    ...PLACE,
    finding: UsageFinding.found({
      detector: 'failing-tool-call',
      stationId: STATION,
      subject: JSON.stringify(['bash', null, ERROR]),
      summary: 'Implementation runs fail bash on 3 tasks in 14 days',
      proposal: null,
      measure: { value: 3, threshold: 3, unit: 'tasks', currency: null },
      runs: 3,
      tasks: 3,
      from: NOW,
      to: NOW,
      agentFingerprint: null,
      facts: [],
      examples: [
        {
          runId: RunId.of('run_b'),
          taskId: TaskId.of('task_b'),
          beganAt: NOW,
          note: 'Failed, then 6 more steps',
          output: null,
          steps: [],
        },
      ],
      namedTasks: [
        { taskId: TaskId.of('task_a'), name: 'A' },
        { taskId: TaskId.of('task_b'), name: 'B' },
      ],
      ...change,
    }),
    now: NOW,
    surfaces: true,
  });

describe('what a station search compares on for a pattern', () => {
  it('gives a usage pattern its per-run signal and the tasks and runs it was found on', () => {
    const evidence = searchEvidenceOf(found());

    expect(evidence).toMatchObject({
      gate: 'yes',
      tasks: [TaskId.of('task_a'), TaskId.of('task_b')],
      runs: [{ runId: RunId.of('run_b'), taskId: TaskId.of('task_b') }],
    });
    expect(signalOfCode(evidence?.code ?? '')).toEqual({
      mode: 'failing-tool-call',
      failure: JSON.stringify(['bash', null, ERROR]),
    });
  });

  it('gives none for a pattern found on no named task, a mode no replay shows, or corrections', () => {
    expect(
      searchEvidenceOf(found({ examples: [], namedTasks: [] })),
    ).toBeNull();
    expect(
      searchEvidenceOf(
        Pattern.ofCorrection({
          ...PLACE,
          key: 'k',
          summary: 'The agent leaves the RUNBOOK describing the old behavior',
          type: 'station',
          member: {
            correctionId: CorrectionId.of('c1'),
            taskId: TaskId.of('task_a'),
            stationId: STATION,
            at: NOW,
          },
          surfaces: true,
        }),
      ),
    ).toBeNull();
  });
});
