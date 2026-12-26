import type {
  CorrectedTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { FixReplayAims } from '@maintenance/application/services/fix-replay-aims.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aFiledPattern,
  aSurfacedPattern,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-06T12:00:00.000Z');

const WORKSPACE = WorkspaceId.of('ws_1');

const aimsOf = (
  onLine: readonly Pattern[],
  pullRequests: Readonly<Record<string, readonly string[]>> = {},
  corrections: readonly Correction[] = [],
) =>
  new FixReplayAims(
    partial<PatternRepository>({
      ofLine: async () => [...onLine],
      find: async (id: PatternId) =>
        onLine.find((each) => each.id.equals(id)) ?? null,
    }),
    partial<CorrectionRepository>({
      find: async (ids) =>
        corrections.filter((each) => ids.some((id) => id.equals(each.id))),
    }),
    partial<WorkPort>({
      task: async (taskId: TaskId) =>
        partial<CorrectedTask>({
          pullRequests: (pullRequests[taskId.value] ?? []).map((url) => ({
            url,
            merged: false,
            closed: false,
          })),
        }),
    }),
    partial<ClockPort>({ now: () => NOW }),
  );

const ofPullRequest = (
  aims: FixReplayAims,
  pullRequest = 506,
  station = 'station_build',
) =>
  aims.ofPullRequest({
    workspaceId: WORKSPACE,
    lineId: LineId.of('line_1'),
    stationId: StationId.of(station),
    pullRequest,
  });

const PR_506 = 'https://github.com/acme/app/pull/506';

const CLAIM =
  "The run does the work its task asks for, without this mistake people kept correcting in this station's work: Agents forget the null check on optional settings";

// What a check compares on for the pattern pattern_1.
const AIM = {
  code: JSON.stringify({
    mode: 'judged-claim',
    claim: CLAIM,
    pattern: 'pattern_1',
  }),
  shows:
    'A judge finds the run makes this mistake people kept correcting, or skips the work: Agents forget the null check on optional settings',
  gate: 'conditional',
  proof: 'replay',
  unused: [],
  tasks: [TaskId.of('task_1'), TaskId.of('task_2')],
  runs: [],
  recent: { tasks: 2, days: 1 },
  countsToolErrors: false,
  lowersCost: false,
  claim: CLAIM,
};

describe('FixReplayAims', () => {
  it('aims a check of a maintenance task’s pull request at that task’s pattern', async () => {
    const filed = aFiledPattern('pattern_1', NOW);
    const aims = aimsOf([filed], { fix_pattern_1: [PR_506] });

    expect(await ofPullRequest(aims)).toEqual(AIM);
  });

  it('aims at none for another pull request, another station, or a pattern no task is fixing', async () => {
    const filed = aFiledPattern('pattern_1', NOW);
    const waiting = aSurfacedPattern('pattern_2', NOW);
    const aims = aimsOf([filed, waiting], { fix_pattern_1: [PR_506] });
    const alone = aimsOf([filed], { fix_pattern_1: [PR_506] });

    expect(await ofPullRequest(aims)).not.toBeNull();
    expect(await ofPullRequest(alone, 507)).toBeNull();
    expect(await ofPullRequest(aims, 506, 'station_review')).toBeNull();
  });

  it('aims at none when two patterns’ tasks opened a pull request of that number', async () => {
    const aims = aimsOf(
      [aFiledPattern('pattern_1', NOW), aFiledPattern('pattern_2', NOW)],
      {
        fix_pattern_1: [PR_506],
        fix_pattern_2: ['https://github.com/acme/other/pull/506'],
      },
    );

    expect(await ofPullRequest(aims)).toBeNull();
  });

  it('leaves out a pull request whose address it cannot read', async () => {
    const aims = aimsOf([aFiledPattern('pattern_1', NOW)], {
      fix_pattern_1: ['https://example.com/506', PR_506],
    });

    expect(await ofPullRequest(aims)).not.toBeNull();
  });

  it('aims a person’s own fix at the pattern they name, and at the runs its corrections fault', async () => {
    const pattern = aSurfacedPattern('pattern_1', NOW);
    const [atFault, noFault] = pattern.members;
    const correctionOf = (
      { correctionId, taskId }: (typeof pattern.members)[number],
      run: string,
      faultsItsRun: boolean,
    ) =>
      partial<Correction>({
        id: correctionId,
        runId: RunId.of(run),
        taskId,
        faultsItsRun,
      });
    const aims = aimsOf([pattern], {}, [
      correctionOf(atFault, 'run_at_fault', true),
      correctionOf(noFault, 'run_stopped', false),
    ]);

    expect(
      await aims.ofPattern({
        workspaceId: WORKSPACE,
        teamId: TeamId.of('team_1'),
        patternId: PatternId.of('pattern_1'),
      }),
    ).toEqual({
      kind: 'found',
      evidence: {
        ...AIM,
        runs: [
          { runId: RunId.of('run_at_fault'), taskId: TaskId.of('task_1') },
        ],
      },
    });
  });

  it('says so when no replay can show the pattern', async () => {
    const pattern = Pattern.ofFinding({
      id: PatternId.of('pattern_skill'),
      workspaceId: WORKSPACE,
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      finding: UsageFinding.found({
        detector: 'unused-skill',
        stationId: StationId.of('station_build'),
        subject: 'release-notes',
        summary: 'No run used the skill in 14 days',
        proposal: null,
        measure: { value: 30, threshold: 20, unit: 'runs', currency: null },
        runs: 30,
        tasks: 2,
        from: NOW,
        to: NOW,
        agentFingerprint: null,
        facts: [],
        examples: [],
        namedTasks: [{ taskId: TaskId.of('task_a'), name: 'A' }],
      }),
      now: NOW,
      surfaces: true,
    });

    expect(
      await aimsOf([pattern]).ofPattern({
        workspaceId: WORKSPACE,
        teamId: TeamId.of('team_1'),
        patternId: PatternId.of('pattern_skill'),
      }),
    ).toEqual({ kind: 'not-replayable' });
  });

  it('knows no pattern of another team, of another workspace, or that is not there', async () => {
    const aims = aimsOf([aFiledPattern('pattern_1', NOW)]);

    for (const [workspace, pattern] of [
      ['ws_other', 'pattern_1'],
      ['ws_1', 'pattern_gone'],
    ]) {
      expect(
        await aims.ofPattern({
          workspaceId: WorkspaceId.of(workspace),
          teamId: TeamId.of('team_1'),
          patternId: PatternId.of(pattern),
        }),
      ).toEqual({ kind: 'unknown' });
    }

    expect(
      await aims.ofPattern({
        workspaceId: WORKSPACE,
        teamId: TeamId.of('team_other'),
        patternId: PatternId.of('pattern_1'),
      }),
    ).toEqual({ kind: 'unknown' });
  });
});
