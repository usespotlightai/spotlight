import { createHash } from 'node:crypto';

import type {
  MemoryReactions,
  PullRequestSettled,
} from '@memory/application/events/handlers/memory-reactions.handler';
import type { MemoryPullRequestsPort } from '@memory/application/ports/memory-pull-requests.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import { CheckMemoryPullRequests } from '@memory/application/services/check-memory-pull-requests.service';
import type { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemoryRetirement } from '@memory/domain/aggregates/memory-retirement.aggregate';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryPullRequests } from '@memory/domain/value-objects/memory-pull-request.vo';
import { MemoryRetirementId } from '@memory/domain/value-objects/memory-retirement-id.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('workspace_1');
const SET = MemorySetId.of('set_1');
const AT = new Date('2026-12-01T00:00:00Z');
const digestOf = (text: string): string =>
  createHash('sha256').update(text).digest('hex');
const HANDBOOK = Repository.of('acme/handbook');
const urlOf = (number: number) =>
  PullRequestUrl.of(`https://github.com/acme/handbook/pull/${number}`);

const fileOf = (text: string): MemoryFile =>
  MemoryFile.of({
    content: text,
    digest: digestOf(text),
    body: MemoryBody.of(text),
    repository: null,
    paths: [],
  });

const setSaying = (
  text: string | null,
  revision = 'revision_1',
  path = 'memory',
) =>
  MemorySet.create({
    id: SET,
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    keys: { line: null, station: null },
    source: MemorySetSource.of({ repository: HANDBOOK.value, path }),
    writable: true,
    files:
      text === null
        ? []
        : [{ name: MemoryName.of('queues'), file: fileOf(text) }],
    lines: [],
    revisions: () => MemoryRevisionId.of(revision),
    at: AT,
    by: ChangeActor.spotlight(WORKSPACE),
  });

const RETIREMENT = MemoryRetirement.propose({
  id: MemoryRetirementId.of('retirement_1'),
  set: setSaying('Queues drain.'),
  revisionId: MemoryRevisionId.of('revision_1'),
  reason: 'It kept not helping.',
  at: AT,
  latest: null,
}).opened({ number: 3, url: urlOf(3) });

interface Team {
  readonly set?: MemorySet | null;
  readonly pushedTo?: boolean;
  /** Somebody settled it between the look at it and the lock. */
  readonly settledMeanwhile?: boolean;
  /** What GitHub does not answer. */
  readonly failing?: 'close' | 'comment';
}

const checking = (
  states: Partial<Record<number, 'open' | 'merged' | 'closed'>>,
  {
    set = setSaying('Queues drain.'),
    pushedTo = false,
    settledMeanwhile = false,
    failing,
  }: Team = {},
) => {
  const did: string[] = [];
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
      opened: async () => [RETIREMENT],
      withIdLocked: async (id) =>
        id.equals(RETIREMENT.id)
          ? settledMeanwhile
            ? RETIREMENT.closed(AT)
            : RETIREMENT
          : null,
      save: async ({ id, stage }) => {
        did.push(`left ${id.value} ${stage.kind}`);
      },
    }),
    partial<MemorySetRepository>({
      withId: async (id) => (id.equals(SET) ? set : null),
    }),
    partial<StandingMemoriesPort>({
      withRevisions: async (revisions) =>
        revisions.some((each) => each.value === 'revision_1')
          ? [partial<StandingMemory>({ digest: digestOf('Queues drain.') })]
          : [],
    }),
    partial<MemoryPullRequestsPort>({
      stateOf: async (_workspaceId, _repository, number) => {
        const state = states[number];

        if (state === undefined) {
          throw new Error('GitHub did not answer');
        }

        return state;
      },
      heldByAPerson: async (_workspaceId, _repository, branch, mark) =>
        pushedTo &&
        branch === 'spotlight/forget-retireme' &&
        mark === 'Spotlight-Memory-Retirement: retirement_1',
      close: async (_workspaceId, repository, number) => {
        if (failing === 'close') {
          throw new Error('GitHub did not answer');
        }

        did.push(`closed ${repository.value} ${number}`);
      },
      comment: async (_workspaceId, repository, number, body) => {
        if (failing === 'comment') {
          throw new Error('GitHub did not answer');
        }

        did.push(`said on ${repository.value} ${number}: ${body}`);
      },
    }),
    partial<MemoryReactions>({
      onPullRequestClosed: async (event) => {
        settled.push(event);
        did.push('settled');
      },
    }),
    { inTransaction: <T>(work: () => Promise<T>) => work() },
    { now: () => AT, sleep: async () => undefined },
    partial<LoggerPort>({ error: () => undefined }),
  );

  return { service, settled, saved, revived, did };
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

  describe('one that retires a memory', () => {
    const OPEN = { 1: 'open', 2: 'open', 3: 'open' } as const;
    const after = async (team: Team) => {
      const run = checking(OPEN, team);

      await run.service.check();

      return run.did;
    };

    it('closes it, and says why, once the team rewrote the memory', async () => {
      expect(
        await after({ set: setSaying('Queues drain first.', 'revision_2') }),
      ).toEqual([
        'closed acme/handbook 3',
        'settled',
        'said on acme/handbook 3: Spotlight closed this pull request: the team changed `queues` after it opened, and what Spotlight found was about the earlier text.',
      ]);
    });

    it.each([
      ['the file', setSaying(null)],
      ['the memory set', null],
    ])('closes it, and says why, once the team removed %s', async (_, set) => {
      expect(await after({ set })).toEqual([
        'closed acme/handbook 3',
        'settled',
        "said on acme/handbook 3: Spotlight closed this pull request: `queues` is no longer in the team's memories, so there is nothing left to forget.",
      ]);
    });

    it('leaves one a person pushed to open, says so and follows it no more', async () => {
      expect(
        await after({
          set: setSaying('Queues drain first.', 'revision_2'),
          pushedTo: true,
        }),
      ).toEqual([
        'left retirement_1 closed',
        'said on acme/handbook 3: The team changed `queues` after this pull request opened, and what Spotlight found was about the earlier text. Somebody pushed to this branch, so Spotlight leaves it open and no longer follows it.',
      ]);
      expect(await after({ set: setSaying(null), pushedTo: true })).toEqual([
        'left retirement_1 merged',
        "said on acme/handbook 3: `queues` is no longer in the team's memories. Somebody pushed to this branch, so Spotlight leaves it open and no longer follows it.",
      ]);
    });

    it('says nothing on one a person pushed to when somebody settled it first', async () => {
      expect(
        await after({ set: null, pushedTo: true, settledMeanwhile: true }),
      ).toEqual([]);
    });

    it('closes it, or leaves it to who pushed to it, once the team moved the memory to another folder', async () => {
      const set = setSaying('Queues drain.', 'revision_1', 'moved');

      expect(await after({ set })).toEqual([
        'closed acme/handbook 3',
        'settled',
        "said on acme/handbook 3: Spotlight closed this pull request: the team moved `queues` to another folder after it opened, so it deletes the memory's old file, not the one it is in now.",
      ]);
      expect(await after({ set, pushedTo: true })).toEqual([
        'left retirement_1 closed',
        "said on acme/handbook 3: The team moved `queues` to another folder after this pull request opened, so it deletes the memory's old file, not the one it is in now. Somebody pushed to this branch, so Spotlight leaves it open and no longer follows it.",
      ]);
    });

    it('leaves it alone while the memory says the same in the same file, as a new revision too', async () => {
      expect(
        await after({ set: setSaying('Queues drain.', 'revision_2') }),
      ).toEqual([]);
      expect(await after({ pushedTo: true })).toEqual([]);
    });

    it('settles it only once GitHub closed it, and whether or not GitHub takes the comment', async () => {
      expect(await after({ set: null, failing: 'close' })).toEqual([]);
      expect(await after({ set: null, failing: 'comment' })).toEqual([
        'closed acme/handbook 3',
        'settled',
      ]);
    });

    it('settles one the team merged first as merged, whatever became of the memory', async () => {
      const run = checking({ ...OPEN, 3: 'merged' }, { set: null });

      await run.service.check();

      expect(run.settled).toEqual([
        { pullRequest: urlOf(3).value, merged: true, closedAt: null },
      ]);
      expect(run.did).toEqual(['settled']);
    });
  });
});
