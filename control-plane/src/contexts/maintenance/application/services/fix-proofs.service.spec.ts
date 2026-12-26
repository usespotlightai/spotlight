import type { FixChecksPort } from '@maintenance/application/ports/fix-checks.port';
import type {
  CorrectedTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { FixProofs } from '@maintenance/application/services/fix-proofs.service';
import type { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { HistoryCheck } from '@maintenance/domain/value-objects/history-check';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const AT = new Date('2026-12-02T10:00:00.000Z');
const PR = 'https://github.com/acme/api/pull/7';
const CLOSED_PR = 'https://github.com/acme/api/pull/6';
const HEAD = 'abc1234';

const checkedOn = (pattern: Pattern, commit: string): Pattern =>
  pattern.checked(
    HistoryCheck.of({
      command: 'npm run lint',
      at: AT,
      results: [
        {
          correctionId: CorrectionId.of('p_1'),
          outcome: 'caught',
          paths: ['src/settings.ts'],
          pathsOmitted: 0,
        },
      ],
      commits: [{ repository: 'acme/api', commit }],
    }),
  );

const taskOf = (taskId: TaskId): CorrectedTask => ({
  id: taskId,
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  title: 'Fix the pattern',
  finishedAt: null,
  pullRequests: [
    { url: CLOSED_PR, merged: false, closed: true },
    { url: PR, merged: false, closed: false },
  ],
});

const usagePattern = (): Pattern =>
  Pattern.ofFinding({
    id: PatternId.of('p'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    finding: UsageFinding.found({
      detector: 'failing-tool-call',
      stationId: StationId.of('station_build'),
      subject: JSON.stringify(['Bash', 'docs-lint', 'index busy']),
      summary: 'Runs fail docs-lint on 3 tasks',
      proposal: null,
      measure: { value: 3, threshold: 3, unit: 'tasks', currency: null },
      runs: 3,
      tasks: 3,
      from: AT,
      to: AT,
      agentFingerprint: null,
      facts: [],
      examples: [],
      namedTasks: [],
    }),
    now: AT,
    surfaces: true,
  });

const proofsOf = (
  stored: Pattern,
  changesConfig = false,
  over: {
    readonly task?: CorrectedTask;
    readonly openHeadOf?: FixChecksPort['openHeadOf'];
    readonly taskWithPullRequest?: TaskId | null;
  } = {},
) => {
  let current = stored;
  const saved: Pattern[] = [];
  const openHeadOf = vi.fn(over.openHeadOf ?? (async () => HEAD));
  const proofs = new FixProofs(
    partial<PatternRepository>({
      fixedIn: async () => current,
      save: async (pattern) => {
        saved.push(pattern);
        current = pattern;
      },
    }),
    partial<WorkPort>({
      task: async (taskId) => over.task ?? taskOf(taskId),
      taskWithPullRequest: async () =>
        over.taskWithPullRequest === undefined
          ? stored.fixedIn
          : over.taskWithPullRequest,
    }),
    partial<FixChecksPort>({ openHeadOf }),
    partial<StationConfigChecks>({
      // GitHub does not send the files, so only a caller that gives up goes on.
      configFilesOf: async (_pattern, _merged, givingUp) => {
        if (!givingUp) {
          throw new Error('GitHub does not answer');
        }

        return changesConfig ? ['spotlight/line.tf'] : [];
      },
    }),
    { now: () => AT, sleep: async () => {} },
    { inTransaction: (work) => work() },
    partial<LoggerPort>({ warn: vi.fn() }),
  );

  return { proofs, saved, openHeadOf };
};

describe('judging the head of a maintenance fix', () => {
  it('passes the open pull request whose head the History check ran on', async () => {
    const filed = checkedOn(aFiledPattern('p', AT), HEAD);
    const { proofs, saved, openHeadOf } = proofsOf(filed);

    await proofs.judgeTask(TaskId.of('fix_p'));

    expect(openHeadOf).toHaveBeenCalledTimes(1);
    expect(saved[saved.length - 1]?.fixProofs).toMatchObject([
      {
        pullRequest: PR,
        head: HEAD,
        proof: { kind: 'proved', changesConfig: false },
        at: AT,
      },
    ]);
  });

  it('fails a pushed head that the History check did not run on', async () => {
    const filed = checkedOn(aFiledPattern('p', AT), HEAD);
    const { proofs, saved } = proofsOf(filed, true);

    await proofs.pushed({
      workspaceId: filed.workspaceId,
      pullRequest: PR,
      head: 'bcd2345',
    });

    expect(saved[saved.length - 1]?.fixProofs).toMatchObject([
      {
        head: 'bcd2345',
        proof: {
          kind: 'not-checked',
          checkedCommit: HEAD,
          changesConfig: true,
        },
      },
    ]);
  });

  it('saves nothing when the verdict did not change', async () => {
    const filed = checkedOn(aFiledPattern('p', AT), HEAD);
    const { proofs, saved } = proofsOf(filed);

    await proofs.judgeTask(TaskId.of('fix_p'));
    await proofs.judgeTask(TaskId.of('fix_p'));

    expect(saved).toHaveLength(1);
  });

  it('judges the other pull requests when GitHub does not answer for one, or says that one is not open', async () => {
    const other = 'https://github.com/acme/api/pull/8';
    const filed = checkedOn(aFiledPattern('p', AT), HEAD);
    const task = {
      ...taskOf(TaskId.of('fix_p')),
      pullRequests: [other, PR].map((url) => ({
        url,
        merged: false,
        closed: false,
      })),
    };

    for (const headOfOther of [
      async () => null,
      async () => {
        throw new Error('GitHub does not answer');
      },
    ]) {
      const { proofs, saved } = proofsOf(filed, false, {
        task,
        openHeadOf: async (_workspace, url) =>
          url === other ? headOfOther() : HEAD,
      });

      await proofs.judgeTask(TaskId.of('fix_p'));

      expect(
        saved[saved.length - 1]?.fixProofs.map((each) => each.pullRequest),
      ).toEqual([PR]);
    }
  });

  it('never fails a fix of a pattern from the runs, which only later runs can show', async () => {
    const { proofs, saved } = proofsOf(
      usagePattern().filed({ kind: 'task', taskId: TaskId.of('fix_p') }, AT),
    );

    await proofs.judgeTask(TaskId.of('fix_p'));

    expect(saved[saved.length - 1]?.fixProofs).toMatchObject([
      { pullRequest: PR, proof: { kind: 'after-settling' } },
    ]);
  });

  it('judges nothing for a push to a pull request no task opened', async () => {
    const filed = checkedOn(aFiledPattern('p', AT), HEAD);
    const { proofs, saved } = proofsOf(filed, false, {
      taskWithPullRequest: null,
    });

    await proofs.pushed({
      workspaceId: filed.workspaceId,
      pullRequest: PR,
      head: HEAD,
    });

    expect(saved).toEqual([]);
  });

  it('leaves a fix that merged as it is', async () => {
    const merged = aFiledPattern('p', AT).followed(
      [{ merged: true, closed: true }],
      AT,
    );
    const { proofs, saved, openHeadOf } = proofsOf(merged);

    await proofs.judgeTask(TaskId.of('fix_p'));
    await proofs.pushed({
      workspaceId: merged.workspaceId,
      pullRequest: PR,
      head: HEAD,
    });

    expect(openHeadOf).not.toHaveBeenCalled();
    expect(saved).toEqual([]);
  });
});
