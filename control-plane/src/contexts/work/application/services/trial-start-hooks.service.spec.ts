import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type {
  LifecycleHooksPort,
  ReplayHookDecision,
} from '@work/application/ports/lifecycle-hooks.port';
import type {
  TaskViewDto,
  TaskViewsPort,
} from '@work/application/ports/task-views.port';
import { TrialStartHooks } from '@work/application/services/trial-start-hooks.service';
import type { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { DispatchSubject } from '@work/domain/value-objects/dispatch-subject';
import { describe, expect, it, vi } from 'vitest';

const UNTIL = new Date('2026-11-28T09:00:10.000Z');

const TRIAL: DispatchSubject = {
  kind: 'trial',
  basedOn: RunId.of('run_original'),
  taskId: TaskId.of('task_1'),
  stationId: StationId.of('station_fix'),
  asOf: null,
  repositories: [],
  followUp: null,
};

const hooking = (
  over: {
    subject?: DispatchSubject;
    view?: boolean;
    listens?: boolean;
    decision?: () => Promise<ReplayHookDecision>;
  } = {},
) => {
  const beforeReplayStart = vi.fn(
    over.decision ??
      (async (): Promise<ReplayHookDecision> => ({
        kind: 'allowed',
        sections: [{ hook: 'ci-brief', text: 'api.spec.ts fails' }],
        skipped: [
          {
            hook: 'ticket',
            because:
              'Step open calls linear.create-issue, which is not read-only.',
          },
        ],
      })),
  );

  return {
    beforeReplayStart,
    hooks: new TrialStartHooks(
      partial<DispatchRepository>({
        find: async () => partial<Dispatch>({ subject: over.subject ?? TRIAL }),
      }),
      partial<TaskViewsPort>({
        of: async (taskId: string, runId: string | null) =>
          (over.view ?? true)
            ? partial<TaskViewDto>({ taskId, runId, teamId: 'team_1' })
            : null,
      }),
      partial<LifecycleHooksPort>({
        listens: async () => over.listens ?? true,
        beforeReplayStart,
      }),
    ),
  };
};

describe('TrialStartHooks', () => {
  it('runs the replay hooks for the task of a trial, named by each hook', async () => {
    const { hooks, beforeReplayStart } = hooking();

    await expect(hooks.before('run_trial', UNTIL, [])).resolves.toEqual({
      kind: 'allowed',
      sections: [{ hook: 'ci-brief', text: 'api.spec.ts fails' }],
      skipped: [
        {
          hook: 'ticket',
          because:
            'Step open calls linear.create-issue, which is not read-only.',
        },
      ],
    });
    expect(beforeReplayStart).toHaveBeenCalledWith(
      { taskId: 'task_1', runId: 'run_trial', teamId: 'team_1' },
      UNTIL,
      [],
    );
  });

  it('runs the hooks a candidate plans, even when no live hook listens', async () => {
    const { hooks, beforeReplayStart } = hooking({ listens: false });
    const planned = [
      {
        key: 'extract',
        definition: { key: 'extract', on: 'run.starting', steps: [] },
        removed: false,
      },
    ];

    await hooks.before('run_trial', UNTIL, planned);

    expect(beforeReplayStart).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'run_trial' }),
      UNTIL,
      planned,
    );
  });

  it('runs no hooks for a run that is no trial, or when no hook listens', async () => {
    const chat = hooking({
      subject: partial<DispatchSubject>({ kind: 'chat' }),
    });
    const quiet = hooking({ listens: false });
    const none = { kind: 'allowed', sections: [], skipped: [] };

    await expect(chat.hooks.before('run_trial', UNTIL, [])).resolves.toEqual(
      none,
    );
    await expect(quiet.hooks.before('run_trial', UNTIL, [])).resolves.toEqual(
      none,
    );
    expect(quiet.beforeReplayStart).not.toHaveBeenCalled();
  });

  it('skips each hook a candidate plans when the trial or its task is gone', async () => {
    const planned = [
      { key: 'extract', definition: { key: 'extract' }, removed: false },
      { key: 'old', definition: null, removed: true },
    ];
    const skipped = {
      kind: 'allowed',
      sections: [],
      skipped: [
        {
          hook: 'extract',
          because: 'The trial or its task is gone, so the hook did not run.',
        },
      ],
    };
    const gone = hooking({
      subject: partial<DispatchSubject>({ kind: 'chat' }),
    });
    const noTask = hooking({ view: false });

    await expect(
      gone.hooks.before('run_trial', UNTIL, planned),
    ).resolves.toEqual(skipped);
    await expect(
      noTask.hooks.before('run_trial', UNTIL, planned),
    ).resolves.toEqual(skipped);
    expect(noTask.beforeReplayStart).not.toHaveBeenCalled();
  });

  it('asks to retry when the hooks cannot answer', async () => {
    const { hooks } = hooking({
      decision: async () => {
        throw new UpstreamError('clairic', 'timed out');
      },
    });

    await expect(hooks.before('run_trial', UNTIL, [])).resolves.toMatchObject({
      kind: 'retry',
    });
  });
});
