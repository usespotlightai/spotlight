import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import type { EndedRun, WorkPort } from '@insights/application/ports/work.port';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordChangeChecks } from '@insights/application/services/record-change-checks.service';
import { RecordRunAction } from '@insights/application/services/record-run-action.service';
import { RecordRunUsageSummary } from '@insights/application/services/record-run-usage-summary.service';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import {
  endedRecord,
  inTransaction,
  RunRecordsInMemory,
  WORKSPACE,
} from '@insights/runs.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const RECEIVED_AT = new Date('2026-09-30T12:00:00.000Z');

const at = (hour: number) =>
  new Date(`2026-09-30T${String(hour).padStart(2, '0')}:00:00.000Z`);

type Ended =
  | [string, number]
  | [string, number, Parameters<typeof endedRecord>[1]];

const workOfTeam = (teamId: string): WorkPort => ({
  unfinishedRuns: async () => [],
  traced: async () => ({ tasks: [], stations: [], outputs: new Map() }),
  endedRun: async (runId) =>
    partial<EndedRun>({
      runId,
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of(teamId),
      taskId: TaskId.of('task_1'),
    }),
  chatRunOf: async () => null,
  taskRunOf: async (runId) => ({
    runId,
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of(teamId),
    taskId: TaskId.of('task_1'),
  }),
  configsInOrder: async () => [],
});

const acting = async (...runs: Ended[]) => {
  const records = new RunRecordsInMemory();
  const deletions = deletionsInMemory();

  for (const [runId, hour, change] of runs) {
    await records.add(endedRecord(runId, { endedAt: at(hour), ...change }));
  }

  const service = new RecordRunAction(
    workOfTeam('team_1'),
    records,
    new FactRecorder(deletions),
    inTransaction,
  );

  return {
    records,
    deletions,
    acted: (
      action: string,
      hour: number,
      after: string | null = null,
      tool: { tool: string; server: string | null } | null = null,
    ) =>
      service.acted({
        taskId: 'task_1',
        workspaceId: 'ws_1',
        stationId: 'station_1',
        action,
        by: 'user_alice',
        afterRunId: after,
        at: at(hour).toISOString(),
        tool: tool?.tool ?? null,
        server: tool?.server ?? null,
      }),
    dismissals: async (runId: string) =>
      (await records.of(RunId.of(runId)))?.dismissals.map((each) => ({
        tool: each.tool,
        server: each.server,
      })) ?? [],
    disposition: async (runId: string) =>
      (await records.of(RunId.of(runId)))?.factWith(null, null, null, null)
        ?.disposition ?? null,
    next: async (runId: string) =>
      (await records.of(RunId.of(runId)))?.actions.decidingAction?.kind ?? null,
    actor: async (runId: string) =>
      (await records.of(RunId.of(runId)))?.actions.decidingAction?.by.value ??
      null,
    answeredAt: async (runId: string) =>
      (await records.of(RunId.of(runId)))?.actions.answer?.at ?? null,
  };
};

describe('recording what a person did after a run', () => {
  it('notes the tool a person dismissed on the run that asked, once however often it is received', async () => {
    const recorder = await acting(['run_1', 9]);
    const tool = { tool: 'mcp__linear__create_issue', server: 'linear' };

    await recorder.acted('dismissed', 10, 'run_1', tool);
    await recorder.acted('dismissed', 10, 'run_1', tool);

    expect(await recorder.dismissals('run_1')).toEqual([tool]);
  });

  it('notes no dismissal for an approval or for a dismissal that names no tool', async () => {
    const recorder = await acting(['run_1', 9]);

    await recorder.acted('approved', 10, 'run_1', {
      tool: 'mcp__linear__create_issue',
      server: 'linear',
    });
    await recorder.acted('dismissed', 11, 'run_1');

    expect(await recorder.dismissals('run_1')).toEqual([]);
  });

  it('attributes the action to the run it names', async () => {
    const recorder = await acting(['run_1', 9], ['run_2', 10]);

    await recorder.acted('sent-back', 11, 'run_1');

    expect(await recorder.next('run_1')).toBe('sent-back');
    expect(await recorder.next('run_2')).toBeNull();
  });

  it('keeps the person who took the run’s deciding action', async () => {
    const recorder = await acting(['run_1', 9]);

    await recorder.acted('accepted', 10, 'run_1');

    expect(await recorder.actor('run_1')).toBe('user_alice');
  });

  it('attributes an action that names no run to the task’s latest run that ended before it', async () => {
    const recorder = await acting(['run_1', 9], ['run_2', 10], ['run_3', 12]);

    await recorder.acted('accepted', 11);

    expect(await recorder.next('run_2')).toBe('accepted');
    expect(await recorder.next('run_1')).toBeNull();
    expect(await recorder.next('run_3')).toBeNull();
  });

  it('attributes an action that names no run to the latest run at the station the task was acted on at', async () => {
    const recorder = await acting(
      ['run_1', 9],
      ['run_2', 10, { stationId: 'station_2' }],
    );

    await recorder.acted('parked', 11);

    expect(await recorder.next('run_1')).toBe('parked');
    expect(await recorder.next('run_2')).toBeNull();
  });

  it('attributes no action to a run cancelled before it ran', async () => {
    const recorder = await acting(
      ['run_1', 9],
      ['run_2', 10, { ending: 'cancelled' }],
    );

    await recorder.acted('accepted', 11);

    expect(await recorder.next('run_1')).toBe('accepted');
    expect(await recorder.next('run_2')).toBeNull();
  });

  it('counts only the first deciding action after a run', async () => {
    const recorder = await acting(['run_1', 9]);

    await recorder.acted('sent-back', 10);
    await recorder.acted('accepted', 11);

    expect(await recorder.next('run_1')).toBe('sent-back');
  });

  it('counts the first deciding action after a run even when it receives a later one first', async () => {
    const recorder = await acting(['run_1', 9]);

    await recorder.acted('accepted', 12, 'run_1');
    await recorder.acted('sent-back', 10, 'run_1');

    expect(await recorder.next('run_1')).toBe('sent-back');
  });

  it('lets the deciding action after a tool approval decide the run, not the approval', async () => {
    const tool = { tool: 'mcp__linear__create_issue', server: 'linear' };
    const decided = async (
      approval: 'approved' | 'dismissed',
      action: string,
    ) => {
      const recorder = await acting(['run_1', 9]);

      await recorder.acted(approval, 10, 'run_1', tool);
      await recorder.acted(action, 11, 'run_1');

      return recorder.disposition('run_1');
    };

    expect(await decided('approved', 'accepted')).toBe('accepted');
    expect(await decided('approved', 'sent-back')).toBe('sent-back');
    expect(await decided('dismissed', 'accepted')).toBe('accepted');
  });

  it('reads a run a person only answered a tool approval for as asking, neither accepted nor sent back', async () => {
    const recorder = await acting(['run_1', 9]);

    await recorder.acted('approved', 10, 'run_1', {
      tool: 'mcp__linear__create_issue',
      server: 'linear',
    });

    expect(await recorder.next('run_1')).toBeNull();
    expect(await recorder.disposition('run_1')).toBe('asked');
  });

  it('does not hand a later action to an earlier run already acted on', async () => {
    const recorder = await acting(['run_1', 9], ['run_2', 10]);
    await recorder.acted('sent-back', 11, 'run_2');

    await recorder.acted('accepted', 12);

    expect(await recorder.next('run_1')).toBeNull();
    expect(await recorder.next('run_2')).toBe('sent-back');
  });

  it('keeps an action that names a run, received before the run ended', async () => {
    const recorder = await acting();

    await recorder.acted('parked', 11, 'run_7');

    expect(await recorder.next('run_7')).toBe('parked');
    expect((await recorder.records.of(RunId.of('run_7')))?.taskId?.value).toBe(
      'task_1',
    );
  });

  it('keeps an answer that names a run, received before the run ended, apart from what decides the run', async () => {
    const recorder = await acting();

    await recorder.acted('answered', 11, 'run_7');

    expect(await recorder.answeredAt('run_7')).not.toBeNull();
    expect(await recorder.next('run_7')).toBeNull();
  });

  it('keeps no action on a run of a team that was deleted', async () => {
    const recorder = await acting();
    await recorder.deletions.markDeleted(
      DeletionScope.ofTeam(WORKSPACE, TeamId.of('team_1')),
    );

    await recorder.acted('dismissed', 11, 'run_7', {
      tool: 'create_issue',
      server: 'linear',
    });

    expect(recorder.records.stored.size).toBe(0);
    expect(recorder.deletions.locks).toEqual(['ws_1 team_1 task_1']);
  });

  it('ignores an action that names no run when the task has no ended run', async () => {
    const recorder = await acting();

    await recorder.acted('accepted', 11);

    expect(recorder.records.stored.size).toBe(0);
  });

  it('ignores an action it does not know', async () => {
    const recorder = await acting(['run_1', 9]);

    await recorder.acted('danced', 10);

    expect(await recorder.next('run_1')).toBeNull();
  });
});

const STACK = { repository: 'api', startedAt: RECEIVED_AT };

describe('recording how a run’s change was checked', () => {
  it('fills in the verdict on a recorded run', async () => {
    const records = new RunRecordsInMemory();
    await records.add(endedRecord('run_1'));

    await new RecordChangeChecks(
      records,
      new FactRecorder(deletionsInMemory()),
      inTransaction,
    ).checked(
      RunId.of('run_1'),
      WORKSPACE,
      TaskId.of('task_1'),
      STACK,
      false,
      RECEIVED_AT,
    );

    expect((await records.of(RunId.of('run_1')))?.checks).toBe('failed');
  });

  it('takes the verdict of the run’s later handover', async () => {
    const records = new RunRecordsInMemory();
    await records.add(endedRecord('run_1'));
    const checking = new RecordChangeChecks(
      records,
      new FactRecorder(deletionsInMemory()),
      inTransaction,
    );

    await checking.checked(
      RunId.of('run_1'),
      WORKSPACE,
      TaskId.of('task_1'),
      STACK,
      false,
      RECEIVED_AT,
    );
    await checking.checked(
      RunId.of('run_1'),
      WORKSPACE,
      TaskId.of('task_1'),
      { ...STACK, startedAt: new Date(STACK.startedAt.getTime() + 60_000) },
      true,
      RECEIVED_AT,
    );

    expect((await records.of(RunId.of('run_1')))?.checks).toBe('passed');
  });

  it('keeps a verdict received before the end of the run', async () => {
    const records = new RunRecordsInMemory();

    await new RecordChangeChecks(
      records,
      new FactRecorder(deletionsInMemory()),
      inTransaction,
    ).checked(
      RunId.of('run_1'),
      WORKSPACE,
      TaskId.of('task_1'),
      STACK,
      null,
      RECEIVED_AT,
    );

    const record = await records.of(RunId.of('run_1'));
    expect(record?.checks).toBe('skipped');
    expect(record?.hasEnded).toBe(false);
    expect(record?.taskId?.value).toBe('task_1');
  });
});

describe('recording how a run used its tools', () => {
  const usage = (runId: string) => ({
    runId,
    workspaceId: 'ws_1',
    listed: true,
    known: true,
    ms: 1_000,
    steps: 3,
    errors: 0,
    changedLines: 0,
    contextTokens: null,
    contextWindow: null,
    contextOverflowed: false,
    harnessCost: null,
    harnessCurrency: null,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    servers: [],
    skillsRead: ['grafana'],
    metered: { calls: 0, inputTokens: 0, outputTokens: 0, cost: null },
  });

  it('keeps no tool use of a run of a team that was deleted', async () => {
    const records = new RunRecordsInMemory();
    const deletions = deletionsInMemory();
    await deletions.markDeleted(
      DeletionScope.ofTeam(WORKSPACE, TeamId.of('team_1')),
    );

    await new RecordRunUsageSummary(
      workOfTeam('team_1'),
      records,
      new FactRecorder(deletions),
      inTransaction,
    ).usageRecorded(usage('run_7'));

    expect(records.stored.size).toBe(0);
    expect(deletions.locks).toEqual(['ws_1 team_1 task_1']);
  });

  it('keeps the tool use of a run, received before the run ended', async () => {
    const records = new RunRecordsInMemory();

    await new RecordRunUsageSummary(
      workOfTeam('team_1'),
      records,
      new FactRecorder(deletionsInMemory()),
      inTransaction,
    ).usageRecorded(usage('run_7'));

    expect(
      (await records.of(RunId.of('run_7')))?.tools?.skillsRead.includes(
        'grafana',
      ),
    ).toBe(true);
  });
  it('keeps nothing of a run that is not listed, nor of a run that works no task', async () => {
    const records = new RunRecordsInMemory();
    const noTask: WorkPort = {
      ...workOfTeam('team_1'),
      taskRunOf: async () => null,
    };

    await new RecordRunUsageSummary(
      workOfTeam('team_1'),
      records,
      new FactRecorder(deletionsInMemory()),
      inTransaction,
    ).usageRecorded({ ...usage('run_7'), listed: false });
    await new RecordRunUsageSummary(
      noTask,
      records,
      new FactRecorder(deletionsInMemory()),
      inTransaction,
    ).usageRecorded(usage('run_8'));

    expect(records.stored.size).toBe(0);
  });
});
