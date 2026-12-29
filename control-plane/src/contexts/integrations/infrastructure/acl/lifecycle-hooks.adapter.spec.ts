import type { HooksListening } from '@integrations/application/services/hooks-listening.service';
import type { LifecycleHookTriggers } from '@integrations/application/services/lifecycle-hook-triggers.service';
import type { RunBeforeHooks } from '@integrations/application/services/run-before-hooks.service';
import { HookBrief } from '@integrations/domain/value-objects/hook-brief.vo';
import { HookDecision } from '@integrations/domain/value-objects/hook-decision.vo';
import { runStarting } from '@integrations/domain/value-objects/hook-event-facts.fake-spec';
import { HookEventFacts } from '@integrations/domain/value-objects/hook-event-facts.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { LifecycleHooks } from '@integrations/infrastructure/acl/lifecycle-hooks.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { TaskViewDto } from '@work/application/ports/task-views.port';
import { describe, expect, it, vi } from 'vitest';

const TASK: TaskViewDto = {
  taskId: 'task_1',
  workspaceId: 'workspace_1',
  teamId: 'team_1',
  title: 'Add a column',
  url: 'https://spotlight.example.com/t/1',
  line: 'delivery',
  station: 'Implementation',
  stationKey: 'implementation',
  marks: {},
  repositories: ['acme/api'],
  pullRequests: [],
  runId: 'run_1',
};

const setUp = (decide = vi.fn()) => {
  const on = vi.fn(async () => true);
  const toolUsed = vi.fn(async () => {});

  return {
    on,
    decide,
    toolUsed,
    hooks: new LifecycleHooks(
      partial<HooksListening>({ on }),
      partial<RunBeforeHooks>({ decide }),
      partial<LifecycleHookTriggers>({ toolUsed }),
    ),
  };
};

describe('LifecycleHooks', () => {
  it('asks whether a hook of the team listens', async () => {
    const { hooks, on } = setUp();

    await expect(hooks.listens('team_1', 'run.starting')).resolves.toBe(true);
    expect(on).toHaveBeenCalledWith(TeamId.of('team_1'), 'run.starting');
  });

  it('hands each use of a tool over with its occurrence', async () => {
    const { hooks, toolUsed } = setUp();
    const used = {
      on: 'tool.used' as const,
      tool: 'github.comment',
      inputs: {},
      output: null,
      failed: false,
    };

    await hooks.after(TASK, used, 'call_1');

    expect(toolUsed).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: TaskId.of('task_1') }),
      {
        on: 'tool.used',
        tool: Tool.of('github.comment'),
        inputs: {},
        output: null,
        failed: false,
      },
      HookOccurrenceKey.of('call_1'),
    );
  });

  it('answers Work in its own words for what the hooks decided', async () => {
    const decide = vi
      .fn()
      .mockResolvedValueOnce(HookDecision.allowed())
      .mockResolvedValueOnce(HookDecision.denied('The hook dba says no'));
    const { hooks } = setUp(decide);
    const until = new Date('2026-11-27T09:01:00.000Z');

    await expect(hooks.beforeRunStart(TASK, until)).resolves.toEqual({
      kind: 'allowed',
      sections: [],
    });
    await expect(hooks.beforeRunStart(TASK, until)).resolves.toEqual({
      kind: 'denied',
      reason: 'The hook dba says no',
    });
    expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: TaskId.of('task_1'),
        runId: RunId.of('run_1'),
      }),
      runStarting(),
      until,
    );
  });

  it.each([
    [null, null],
    [
      'https://github.com/acme/api/pull/7',
      PullRequestUrl.of('https://github.com/acme/api/pull/7'),
    ],
  ])(
    'asks about a push onto the pull request %s, and says when a hook failed',
    async (pullRequest, told) => {
      const decide = vi
        .fn()
        .mockResolvedValue(HookDecision.denied('no').withFailure());
      const { hooks } = setUp(decide);
      const until = new Date('2026-11-27T09:01:00.000Z');

      await expect(
        hooks.beforePush(
          TASK,
          {
            on: 'pull-request.opening',
            pullRequest,
            repository: 'acme/api',
            branch: 'fix/queue',
            title: 'Fix the queue',
            changed: ['db/1.sql'],
            changedComplete: true,
          },
          until,
        ),
      ).resolves.toEqual({ denial: 'no', afterFailure: true });
      expect(decide).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: TaskId.of('task_1') }),
        HookEventFacts.of({
          on: 'pull-request.opening',
          pullRequest: told,
          repository: Repository.of('acme/api'),
          branch: 'fix/queue',
          title: 'Fix the queue',
          changed: ['db/1.sql'],
          changedComplete: true,
        }),
        until,
      );
    },
  );

  it('answers a tool hook with no briefing sections', async () => {
    const section = HookBrief.from(HookKey.of('audit'), 'some text');
    const { hooks } = setUp(
      vi.fn().mockResolvedValue(HookDecision.allowed(section ? [section] : [])),
    );

    await expect(
      hooks.before(TASK, { on: 'tool.using', tool: 'ci.rerun', inputs: {} }),
    ).resolves.toEqual({ kind: 'allowed' });
  });

  it('hands Work the text the hooks add to the briefing', async () => {
    const section = HookBrief.from(
      HookKey.of('failing-test'),
      'The failing test is api.spec.ts',
    );
    const decide = vi
      .fn()
      .mockResolvedValue(HookDecision.allowed(section ? [section] : []));
    const { hooks } = setUp(decide);

    await expect(
      hooks.beforeRunStart(TASK, new Date('2026-11-27T09:01:00.000Z')),
    ).resolves.toEqual({
      kind: 'allowed',
      sections: [
        { hook: 'failing-test', text: 'The failing test is api.spec.ts' },
      ],
    });
  });
});
