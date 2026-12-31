import type { HappeningsPort } from '@agents/application/ports/happenings.port';
import type { DeliveryReactionsPort } from '@integrations/application/ports/delivery-reactions.port';
import { WakingDeliveryReactions } from '@integrations/application/services/waking-delivery-reactions.service';
import { DeliveryFailure } from '@integrations/domain/value-objects/delivery-failure.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  type Happened,
  PULL_REQUEST_MARK,
  REVIEW_MARK,
  REVIEW_ROLE,
} from '@work/application/contracts/happenings.contract';
import type { HappeningOriginsPort } from '@work/application/ports/happening-origins.port';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const OTHER = TeamId.of('team_2');

const failed = (over: Partial<Happened> = {}): Happened => ({
  happening: 'github.checks.failed',
  summary: 'The checks failed.',
  answers: false,
  state: 'raised',
  correlationKeys: { branch: 'main', marks: [] },
  facts: { repository: 'acme/api', branch: 'main' },
  message: null,
  ourOwn: false,
  opens: null,
  ...over,
});

const waking = (fromAgent = false) => {
  const react = vi.fn<DeliveryReactionsPort['react']>(async () => null);
  const arrived = vi.fn<HappeningsPort['arrived']>(async () => {});
  const teamsIn = vi.fn<HappeningOriginsPort['teamsIn']>(async () => [
    TEAM,
    OTHER,
  ]);
  const openTasksOf = vi.fn<HappeningOriginsPort['openTasksOf']>(
    async () => [],
  );

  return {
    reactions: new WakingDeliveryReactions(
      { react },
      { arrived },
      { isFromAgent: async () => fromAgent, openTasksOf, teamsIn },
      partial<LoggerPort>({ warn: vi.fn() }),
    ),
    react,
    arrived,
    openTasksOf,
    teamsIn,
  };
};

describe('WakingDeliveryReactions', () => {
  it('tells the agents of each team that works in the repository', async () => {
    const { reactions, arrived } = waking();

    expect(
      await reactions.react(WORKSPACE, null, [failed()], 'delivery_1'),
    ).toBeNull();
    expect(arrived.mock.calls).toEqual([
      [
        {
          workspaceId: WORKSPACE,
          teamIds: [TEAM, OTHER],
          event: 'github.checks.failed',
          facts: { state: 'raised', repository: 'acme/api', branch: 'main' },
          key: 'github.checks.failed\ndelivery_1\n{"state":"raised","repository":"acme/api","branch":"main"}',
          causedByTask: false,
          openTasks: arrived.mock.calls[0]?.[0].openTasks,
        },
      ],
    ]);
  });

  it('tells the agents of the team whose connection brought it', async () => {
    const { reactions, arrived, teamsIn } = waking();

    await reactions.react(WORKSPACE, TEAM, [failed()], 'delivery_1');

    expect(arrived.mock.calls[0]?.[0].teamIds).toEqual([TEAM]);
    expect(teamsIn).not.toHaveBeenCalled();
  });

  it('names one occurrence the same, whichever delivery brings it', async () => {
    const { reactions, arrived } = waking();
    const once = failed({ occurrence: 'check-suite-failure\n7' });

    await reactions.react(WORKSPACE, TEAM, [once], 'delivery_1');
    await reactions.react(WORKSPACE, TEAM, [once], 'delivery_2');

    expect(new Set(arrived.mock.calls.map(([each]) => each.key)).size).toBe(1);
  });

  it('tells once what a task and a review both hear, and each label apart', async () => {
    const { reactions, arrived } = waking();
    const labelled = (label: string) =>
      failed({ happening: 'github.pull_request.labelled', facts: { label } });

    await reactions.react(
      WORKSPACE,
      TEAM,
      [
        failed(),
        failed({ correlationKeys: { branch: null, marks: [] } }),
        labelled('bug'),
        labelled('urgent'),
      ],
      'delivery_1',
    );

    expect(
      arrived.mock.calls.map(([each]) => [each.event, each.facts['label']]),
    ).toEqual([
      ['github.checks.failed', undefined],
      ['github.pull_request.labelled', 'bug'],
      ['github.pull_request.labelled', 'urgent'],
    ]);
  });

  it('says when it comes from a task of an agent', async () => {
    const { reactions, arrived } = waking(true);

    await reactions.react(WORKSPACE, TEAM, [failed()], 'delivery_1');

    expect(arrived.mock.calls[0]?.[0].causedByTask).toBe(true);
  });

  it('asks for the open tasks of all that the same news names, and only when somebody waits for it', async () => {
    const { reactions, arrived, openTasksOf } = waking();
    const review = { branch: null, marks: [{ kind: 'review', value: 'pr' }] };
    const task = { id: TaskId.of('task_1'), teamId: TEAM };

    openTasksOf.mockResolvedValue([task]);

    await reactions.react(
      WORKSPACE,
      TEAM,
      [failed(), failed({ correlationKeys: review })],
      'delivery_1',
    );

    expect(openTasksOf).not.toHaveBeenCalled();
    expect(await arrived.mock.calls[0]?.[0].openTasks()).toEqual([task]);
    expect(openTasksOf.mock.calls).toEqual([
      [WORKSPACE, [failed().correlationKeys, review]],
    ]);
  });

  it('looks for the task that made a pull request also where only a review is asked for', async () => {
    const { reactions, arrived, openTasksOf } = waking();
    const pullRequest = 'https://github.com/acme/api/pull/7';
    const correlationKeys = {
      branch: null,
      marks: [{ kind: REVIEW_MARK, value: pullRequest }],
    };

    await reactions.react(
      WORKSPACE,
      TEAM,
      [
        failed({
          happening: 'github.pull_request.opened',
          correlationKeys,
          opens: {
            lineRole: REVIEW_ROLE,
            station: null,
            title: 'Fix the login',
            description: null,
            assignEmail: null,
            marks: correlationKeys.marks,
            review: {
              trigger: 'opened',
              pullRequest,
              author: null,
              outside: false,
              draft: false,
              branch: 'fix/login-12345678',
            },
          },
        }),
      ],
      'delivery_1',
    );
    await arrived.mock.calls[0]?.[0].openTasks();

    expect(openTasksOf).toHaveBeenCalledWith(WORKSPACE, [
      correlationKeys,
      {
        branch: 'fix/login-12345678',
        marks: [{ kind: PULL_REQUEST_MARK, value: pullRequest }],
      },
    ]);
  });

  it('leaves what asks an agent by name', async () => {
    const { reactions, arrived } = waking();

    await reactions.react(
      WORKSPACE,
      TEAM,
      [
        failed({
          asksAgent: {
            gitHubAccount: '42',
            marks: [],
            surroundings: null,
            role: 'asks',
            unnamed: 'nobody',
            repository: 'acme/api',
          },
        }),
      ],
      'delivery_1',
    );

    expect(arrived).not.toHaveBeenCalled();
  });

  it('waits until work reacted, and tries again when the agents could not hear it', async () => {
    const { reactions, react, arrived } = waking();
    const held = DeliveryFailure.transient('held');
    react.mockResolvedValueOnce(held);

    expect(
      await reactions.react(WORKSPACE, TEAM, [failed()], 'delivery_1'),
    ).toBe(held);
    expect(arrived).not.toHaveBeenCalled();

    arrived.mockRejectedValueOnce(new TypeError('no answer'));

    expect(
      await reactions.react(WORKSPACE, TEAM, [failed()], 'delivery_1'),
    ).toMatchObject({ transient: true });
  });
});
