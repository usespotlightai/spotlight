import type { FixChecksPort } from '@maintenance/application/ports/fix-checks.port';
import type {
  CorrectedTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { FixProofs } from '@maintenance/application/services/fix-proofs.service';
import type { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { HistoryCheck } from '@maintenance/domain/value-objects/history-check';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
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
  pullRequests: [
    { url: CLOSED_PR, merged: false, closed: true },
    { url: PR, merged: false, closed: false },
  ],
});

const proofsOf = (stored: Pattern, changesConfig = false) => {
  let current = stored;
  const saved: Pattern[] = [];
  const openHeadOf = vi.fn(async () => HEAD);
  const proofs = new FixProofs(
    partial<PatternRepository>({
      fixedIn: async () => current,
      save: async (pattern) => {
        saved.push(pattern);
        current = pattern;
      },
    }),
    partial<WorkPort>({
      task: async (taskId) => taskOf(taskId),
      taskWithPullRequest: async () => stored.fixedIn,
    }),
    partial<FixChecksPort>({ openHeadOf }),
    partial<StationConfigChecks>({
      configFilesOf: async () => (changesConfig ? ['spotlight/line.tf'] : []),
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
      { pullRequest: PR, head: HEAD, proof: { kind: 'proved' } },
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
