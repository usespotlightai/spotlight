import type { RepositorySettingsPort } from '@github/application/ports/repository-settings.port';
import type { LeasedRunFacts } from '@runs/application/ports/run-leases.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ChatRunWork } from '@work/application/services/chat-run-work';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import type { MainChatStandIns } from '@work/application/services/main-chat-stand-ins.service';
import { tracesOver } from '@work/application/services/run-traces.fake-spec';
import { defaultBranchIs } from '@work/application/services/run-works.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-07T09:00:00.000Z');

const chat = Chat.start({
  agent: AgentId.of('agent_juno'),
  lines: [],
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  startedBy: UserId.of('user_1'),
  harness: HarnessId.of('claude-code'),
  repositories: [Repository.of('acme/api')],
  body: ChatMessageBody.fromInput('Plan how retries back off.'),
  now: NOW,
  newId: () => 'chat_1',
});

const CLOCK: ClockPort = { now: () => NOW, sleep: async () => {} };

const onBranch = vi.fn(async () => null);

const work = new ChatRunWork(
  partial<LeasedRunFacts>({}),
  chat,
  partial<ChatRepository>({}),
  partial<TaskRepository>({ onBranch }),
  defaultBranchIs('main'),
  CLOCK,
  tracesOver(),
  standInsAmong(),
);

const pushed = (ref: string) =>
  RefUpdate.of({ ref, from: 'a'.repeat(40), to: 'c'.repeat(40) });

const tool = (approval: ApprovalNeeded | null) =>
  DeclaredTool.of({
    readOnly: false,
    tool: Tool.of('linear.comment'),
    description: 'Comment on the issue.',
    approval,
  });

describe('the work of a chat run', () => {
  it('lets a chat push a branch no task owns', async () => {
    await expect(
      work.pushRefusal(Repository.of('acme/api'), [
        pushed('refs/heads/fix/retries'),
      ]),
    ).resolves.toBeNull();
    expect(onBranch).toHaveBeenCalledOnce();
  });

  it('lets the probe before a large push through without asking GitHub', async () => {
    const asked = vi.fn(async () => 'main');
    const probing = new ChatRunWork(
      partial<LeasedRunFacts>({}),
      chat,
      partial<ChatRepository>({}),
      partial<TaskRepository>({ onBranch }),
      partial<RepositorySettingsPort>({ defaultBranchNameOf: asked }),
      CLOCK,
      tracesOver(),
      standInsAmong(),
    );

    await expect(
      probing.pushRefusal(Repository.of('acme/api'), []),
    ).resolves.toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  it('refuses a push it cannot check while GitHub does not answer', async () => {
    const offline = new ChatRunWork(
      partial<LeasedRunFacts>({}),
      chat,
      partial<ChatRepository>({}),
      partial<TaskRepository>({ onBranch }),
      partial<RepositorySettingsPort>({
        defaultBranchNameOf: async () => {
          throw new Error('rate limited');
        },
      }),
      CLOCK,
      tracesOver(),
      standInsAmong(),
    );

    await expect(
      offline.pushRefusal(Repository.of('acme/api'), [
        pushed('refs/heads/fix/retries'),
      ]),
    ).resolves.toBe(
      'Spotlight could not read the default branch of acme/api from GitHub, so it cannot check this push. Push again in a minute.',
    );
  });

  it('refuses a push that also updates the default branch, and says why', async () => {
    await expect(
      work.pushRefusal(Repository.of('acme/api'), [
        pushed('refs/heads/fix/retries'),
        pushed('refs/heads/main'),
      ]),
    ).resolves.toBe(
      'main is the default branch. Push the change to a new branch and open a pull request.',
    );
  });

  const callOf = (declared: DeclaredTool) =>
    declared.callWith(ToolInputs.of({}));

  it('marks a push before it is carried', async () => {
    const effects = new InMemoryEffects();
    const pushing = new ChatRunWork(
      partial<LeasedRunFacts>({ runId: RunId.of('run_1') }),
      chat,
      partial<ChatRepository>({}),
      partial<TaskRepository>({ onBranch }),
      defaultBranchIs('main'),
      CLOCK,
      tracesOver(effects),
      standInsAmong(),
    );

    await pushing.pushing();
    await pushing.pushing();

    expect(await effects.scopesUnder('run:run_1:')).toEqual(['run:run_1:push']);
  });

  it('uses a tool that needs no approval', async () => {
    const free = tool(null);

    expect((await work.clearFor(free, callOf(free), null)).kind).toBe(
      'approved',
    );
  });

  it('asks in the chat before a call that a person has to approve', async () => {
    const save = vi.fn<ChatRepository['save']>(async () => {});
    const runId = RunId.of('run_1');
    const asking = new ChatRunWork(
      partial<LeasedRunFacts>({ runId }),
      chat.assignRun(runId, NOW),
      partial<ChatRepository>({ save }),
      partial<TaskRepository>({ onBranch }),
      defaultBranchIs('main'),
      CLOCK,
      tracesOver(),
      standInsAmong(),
    );
    const declared = tool(
      ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
    );

    expect(await asking.clearFor(declared, callOf(declared), null)).toEqual({
      kind: 'pending',
    });
    expect(save.mock.calls[0]?.[0].messages[1]?.approval?.because).toBe(
      'It posts publicly.',
    );
  });

  it('asks nobody to connect an integration', async () => {
    expect(
      await work.askToConnect(tool(null), {
        integration: 'linear',
        integrationName: 'Linear',
        personId: 'user_1',
        because: 'not-connected',
        host: null,
      }),
    ).toEqual({
      kind: 'denied',
      reason:
        'Linear acts as the person this is for, and they have not connected it. Ask them to connect it in their settings and to reply here.',
    });
  });

  it('dismisses a permission the harness asks for', async () => {
    expect(await work.clearPermission()).toBe('dismissed');
  });

  it.each([
    ['may plan', false, true],
    ['follows text from outside', true, false],
  ])(
    'tells a run that %s how to come back to a branch that another run has',
    async (_name, limited, plans) => {
      const waiting = new ChatRunWork(
        partial<LeasedRunFacts>({ runId: RunId.of('run_1') }),
        partial<Chat>({
          id: chat.id,
          followsTextFromOutside: limited,
          limit: limited ? 'woken-from-outside' : null,
          pushLimit: limited ? 'woken-from-outside' : null,
        }),
        partial<ChatRepository>({}),
        partial<TaskRepository>({
          onBranch: async () =>
            partial<Task>({
              heldFor: () => true,
              pullRequestIn: () =>
                PullRequestUrl.of('https://github.com/acme/api/pull/7'),
            }),
        }),
        defaultBranchIs('main'),
        CLOCK,
        tracesOver(),
        partial<MainChatStandIns>({
          holderOf: async () => chat.id,
          replacedFrom: async () => null,
          takenBranch: async () => Branch.of('fix/retries'),
        }),
      );
      const refusal = await waiting.pushRefusal(Repository.of('acme/api'), [
        pushed('refs/heads/fix/retries'),
      ]);

      expect(refusal).toContain('Another run of yours has branch fix/retries');
      expect(refusal?.includes('plan-wake-up')).toBe(plans);
    },
  );

  it('pushes nothing to its own pull request while it looks back, also after text from outside', async () => {
    const pushes = (pushLimit: Chat['pushLimit']) =>
      new ChatRunWork(
        partial<LeasedRunFacts>({ runId: RunId.of('run_1') }),
        partial<Chat>({ id: chat.id, limit: 'woken-from-outside', pushLimit }),
        partial<ChatRepository>({}),
        partial<TaskRepository>({
          onBranch: async () =>
            partial<Task>({
              heldFor: () => true,
              pullRequestIn: () =>
                PullRequestUrl.of('https://github.com/acme/api/pull/7'),
            }),
        }),
        defaultBranchIs('main'),
        CLOCK,
        tracesOver(),
        partial<MainChatStandIns>({
          holderOf: async () => chat.id,
          replacedFrom: async () => null,
          takenBranch: async () => null,
        }),
      ).pushRefusal(Repository.of('acme/api'), [
        pushed('refs/heads/fix/retries'),
      ]);

    expect(await pushes('woken-from-outside')).toBeNull();
    expect(await pushes('only-looks-back')).toContain(
      'only looks back at completed tasks',
    );
  });
});
