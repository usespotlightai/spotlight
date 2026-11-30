import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import {
  MEMORY_DRAFT_LIMIT,
  memoryDraftOf,
} from '@maintenance/domain/services/memory-draft';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const READ_A = JSON.stringify(['read', 'repo/a.ts']);

const SEARCH = JSON.stringify(['search', 'Grep', 'createRoute']);

const NOW = new Date('2026-11-30T12:00:00.000Z');

const patternOf = (input: {
  detector: 'rediscovery' | 'slow-setup';
  facts: readonly { label: string; value: string }[];
  steps: readonly number[];
  targets?: readonly string[];
}): Pattern =>
  Pattern.ofFinding({
    id: PatternId.of('pattern_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    finding: UsageFinding.found({
      detector: input.detector,
      stationId: StationId.of('station_build'),
      subject: null,
      summary: 'Implementation runs read repo/a.ts before their first change',
      proposal: null,
      measure: { value: 80, threshold: 60, unit: '% of runs', currency: null },
      runs: 10,
      tasks: 3,
      from: NOW,
      to: NOW,
      agentFingerprint: null,
      facts: input.facts,
      examples: [
        {
          runId: RunId.of('run_1'),
          taskId: TaskId.of('task_1'),
          beganAt: NOW,
          note: 'Read repo/a.ts',
          output: null,
          steps: input.steps,
        },
      ],
      namedTasks: [],
      targets: input.targets ?? [READ_A, SEARCH],
    }),
    now: NOW,
    surfaces: true,
  });

describe('the memory a usage pattern drafts', () => {
  it('cites the steps of an example run, and says what runs check before they change anything, with no evidence', () => {
    expect(
      memoryDraftOf(
        patternOf({
          detector: 'rediscovery',
          facts: [{ label: 'Calls before the first change', value: '12' }],
          steps: [3, 1_000_004],
        }),
      ),
    ).toEqual({
      taskId: TaskId.of('task_1'),
      runId: RunId.of('run_1'),
      steps: [3, 1_000_004],
      body: 'Before they change anything, runs usually check repo/a.ts and the search "createRoute". Start there.',
    });
  });

  it('cuts the list of reads to fit the limit of a memory, never the instruction', () => {
    const targets = Array.from({ length: 30 }, (_, n) =>
      JSON.stringify([
        'read',
        `repo/${String(n).padStart(3, '0')}/${'x'.repeat(100)}.ts`,
      ]),
    );
    const { body } = memoryDraftOf(
      patternOf({ detector: 'rediscovery', facts: [], steps: [1], targets }),
    );

    expect(body.length).toBeLessThanOrEqual(MEMORY_DRAFT_LIMIT);
    expect(
      body.startsWith(
        'Before they change anything, runs usually check repo/000/',
      ),
    ).toBe(true);
    expect(body).toMatch(/ and \d+ more\. Start there\.$/);
  });

  it('drafts nothing for a pattern that files no memory, or that cites no step', () => {
    expect(() =>
      memoryDraftOf(
        patternOf({ detector: 'slow-setup', facts: [], steps: [1] }),
      ),
    ).toThrow(PatternNotRoutableError);
    expect(() =>
      memoryDraftOf(
        patternOf({ detector: 'rediscovery', facts: [], steps: [] }),
      ),
    ).toThrow(PatternNotRoutableError);
    expect(() =>
      memoryDraftOf(
        patternOf({
          detector: 'rediscovery',
          facts: [],
          steps: [1],
          targets: ['not a read'],
        }),
      ),
    ).toThrow(PatternNotRoutableError);
  });
});
