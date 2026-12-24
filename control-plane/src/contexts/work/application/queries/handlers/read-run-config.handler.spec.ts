import type {
  RunConfigSummary,
  RunConfigView,
  RunReaderPort,
} from '@work/application/ports/run-reader.port';
import { ReadRunConfigHandler } from '@work/application/queries/handlers/read-run-config.handler';
import { ReadRunConfigQuery } from '@work/application/queries/read-run-config.query';
import {
  inWorkspace,
  runAccessWhere,
} from '@work/application/services/run-access.fake-spec';
import type { StationConfigParts } from '@work/domain/value-objects/station-config.vo';
import { describe, expect, it, vi } from 'vitest';

const PARTS: StationConfigParts = {
  prompt: 'Implement it.',
  harness: 'claude-code',
  model: null,
  effort: 'high',
  profile: null,
  image: null,
  repositories: [],
  skills: [],
  tools: [],
  decisions: false,
  memories: false,
  memoryFiles: [],
};

const configured = (
  runId: string,
  fingerprint: string,
  parts: Partial<StationConfigParts> = {},
): RunConfigView => ({
  runId,
  taskId: `task_of_${runId}`,
  fingerprint: fingerprint.repeat(64),
  parts: { ...PARTS, ...parts },
});

const reading = (found: RunConfigSummary | null) =>
  new ReadRunConfigHandler(
    {
      listForTask: vi.fn(),
      listForTeam: vi.fn(),
      listForTeamTasks: vi.fn(),
      findForTeam: vi.fn(),
      notesFor: vi.fn(),
      taskNotesBetween: vi.fn(),
      taskMoves: vi.fn(),
      configFor: vi.fn().mockResolvedValue(found && inWorkspace(found)),
    } satisfies RunReaderPort,
    runAccessWhere(true),
  ).execute(new ReadRunConfigQuery('team_1', 'run_2', 'user_1'));

describe('ReadRunConfigHandler', () => {
  it('finds nothing for a run the viewer cannot see', async () => {
    expect(await reading(null)).toBeNull();
  });

  it('answers no config for a run that recorded none', async () => {
    expect(
      await reading({ ran: null, before: null, toolsOnMarks: [] }),
    ).toEqual({
      fingerprint: null,
      config: null,
      changedSince: null,
      toolsOnMarks: [],
    });
  });

  it('names the station’s run before, and what changed, when that run ran another config', async () => {
    const found = await reading({
      ran: configured('run_2', 'b', { effort: 'xhigh' }),
      before: configured('run_1', 'a'),
      toolsOnMarks: [],
    });

    expect(found?.fingerprint).toBe('b'.repeat(64));
    expect(found?.changedSince).toEqual({
      runId: 'run_1',
      taskId: 'task_of_run_1',
      fingerprint: 'a'.repeat(64),
      changes: [
        {
          part: 'effort',
          name: null,
          kind: 'changed',
          was: 'high',
          now: 'xhigh',
        },
      ],
    });
  });

  it('names no run before when the station ran the same config then', async () => {
    const found = await reading({
      ran: configured('run_2', 'a'),
      before: configured('run_1', 'a'),
      toolsOnMarks: [],
    });

    expect(found?.changedSince).toBeNull();
  });

  it('names the tools the run had from its task’s marks, apart from its config', async () => {
    const found = await reading({
      ran: configured('run_2', 'a'),
      before: null,
      toolsOnMarks: ['sentry.get-issue'],
    });

    expect(found?.toolsOnMarks).toEqual(['sentry.get-issue']);
    expect(found?.config?.tools).not.toContain('sentry.get-issue');
  });
});
