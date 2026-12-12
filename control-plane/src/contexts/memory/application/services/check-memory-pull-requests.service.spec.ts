import type {
  MemoryReactions,
  PullRequestSettled,
} from '@memory/application/events/handlers/memory-reactions.handler';
import type { MemoryPullRequestsPort } from '@memory/application/ports/memory-pull-requests.port';
import { CheckMemoryPullRequests } from '@memory/application/services/check-memory-pull-requests.service';
import type { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import type { MemoryRetirement } from '@memory/domain/aggregates/memory-retirement.aggregate';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import { MemoryPullRequests } from '@memory/domain/value-objects/memory-pull-request.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('workspace_1');
const HANDBOOK = Repository.of('acme/handbook');
const urlOf = (number: number) =>
  PullRequestUrl.of(`https://github.com/acme/handbook/pull/${number}`);

const checking = (
  states: Partial<Record<number, 'open' | 'merged' | 'closed'>>,
) => {
  const settled: PullRequestSettled[] = [];
  const saved: unknown[] = [];
  const revived = partial<MemoryProposalSet>({ stalled: false });
  const stalled = partial<MemoryProposalSet>({
    taskId: TaskId.of('task_1'),
    stalled: true,
    revive: () => revived,
  });
  const service = new CheckMemoryPullRequests(
    partial<MemoryProposalSetRepository>({
      stalled: async () => [stalled],
      forTaskLocked: async () => stalled,
      save: async (set) => {
        saved.push(set);
      },
      withOpenPullRequests: async () => [
        partial<MemoryProposalSet>({
          workspaceId: WORKSPACE,
          pullRequests: MemoryPullRequests.of(
            [1, 2].map((number) => ({
              repository: number === 1 ? Repository.of('acme/api') : HANDBOOK,
              branch: `spotlight/memory-${number}`,
              number,
              url: urlOf(number),
              state: 'open',
              held: false,
            })),
          ),
        }),
      ],
    }),
    partial<MemoryRetirementRepository>({
      opened: async () => [
        partial<MemoryRetirement>({
          workspaceId: WORKSPACE,
          repository: HANDBOOK,
          pullRequest: { number: 3, url: urlOf(3) },
        }),
      ],
    }),
    partial<MemoryPullRequestsPort>({
      stateOf: async (_workspaceId, _repository, number) => {
        const state = states[number];

        if (state === undefined) {
          throw new Error('GitHub did not answer');
        }

        return state;
      },
    }),
    partial<MemoryReactions>({
      onPullRequestClosed: async (event) => {
        settled.push(event);
      },
    }),
    { inTransaction: <T>(work: () => Promise<T>) => work() },
    partial<LoggerPort>({ error: () => undefined }),
  );

  return { service, settled, saved, revived };
};

describe('checking memory pull requests on the code host', () => {
  it('settles the ones that merged or closed unheard, past one the code host could not answer for', async () => {
    const { service, settled } = checking({ 2: 'merged', 3: 'closed' });

    await service.check();

    expect(settled).toEqual([
      { pullRequest: urlOf(2).value, merged: true, closedAt: null },
      { pullRequest: urlOf(3).value, merged: false, closedAt: null },
    ]);
  });

  it('drafts again a proposal set whose drafting gave up', async () => {
    const { service, saved, revived } = checking({
      1: 'open',
      2: 'open',
      3: 'open',
    });

    await service.check();

    expect(saved).toEqual([revived]);
  });

  it('settles nothing while they are all still open', async () => {
    const { service, settled } = checking({ 1: 'open', 2: 'open', 3: 'open' });

    await service.check();

    expect(settled).toEqual([]);
  });
});
