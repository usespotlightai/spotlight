import { createHash } from 'node:crypto';

import { MemoryReactions } from '@memory/application/events/handlers/memory-reactions.handler';
import type { ReviewsPort } from '@memory/application/ports/reviews.port';
import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemoryRetirement } from '@memory/domain/aggregates/memory-retirement.aggregate';
import {
  MemorySet,
  type NamedMemoryFile,
} from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryRetirementId } from '@memory/domain/value-objects/memory-retirement-id.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-10T09:00:00Z');
const WORKSPACE = WorkspaceId.of('workspace_1');
const SET = MemorySetId.of('set_1');
const SOURCE = MemorySetSource.of({
  repository: 'acme/handbook',
  path: 'memory',
});

const setHolding = (files: readonly NamedMemoryFile[]): MemorySet =>
  MemorySet.create({
    id: SET,
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    keys: { line: null, station: null },
    source: SOURCE,
    files,
    writable: true,
    lines: [],
    revisions: () => MemoryRevisionId.of('revision_1'),
    at: NOW,
    by: ChangeActor.spotlight(WORKSPACE),
  });

const memorySet = setHolding([]);

const PULL_REQUEST = PullRequestUrl.of(
  'https://github.com/acme/handbook/pull/4',
);

// A task's proposal to forget the memory, which a person accepted and a pull request deletes.
const wishOpenedIn = (url: PullRequestUrl): MemoryProposalSet => {
  const run = RunId.of('run_1');
  const id = MemoryProposalId.of('wish_1');
  const task = TaskId.of('task_1');

  return MemoryProposalSet.create({
    id: MemoryProposalSetId.of('proposals_1'),
    taskId: task,
    workspaceId: WORKSPACE,
  })
    .remember(
      MemoryProposal.forgetting({
        id,
        forgotten: {
          key: MemoryKey.parse('queues'),
          body: MemoryBody.of('Queues drain.'),
          scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
        },
        reason: 'The queue is gone.',
        provenance: MemoryProvenance.of({
          taskId: task,
          runId: run,
          steps: [1],
          notes: [],
        }),
        recordedAt: NOW,
      }),
    )
    .accept({ runId: run, id, by: UserId.of('user_1'), at: NOW })
    .drafted({
      opened: [
        {
          pullRequest: {
            repository: SOURCE.repository,
            branch: 'spotlight/memory-task_1',
            number: 4,
            url,
          },
          written: [
            {
              proposal: id,
              setId: SET,
              name: MemoryName.of('queues'),
              folder: SOURCE.path,
            },
          ],
        },
      ],
      found: [],
      held: [],
      emptied: [],
      unwritable: [],
      failed: [],
      at: NOW,
    });
};

const askedFor = async (stored: MemorySet | null): Promise<unknown[]> => {
  const asked: unknown[] = [];
  const reactions = new MemoryReactions(
    partial<ReviewsPort>({}),
    partial<MemoryProposalSetRepository>({
      writtenTo: async (setId, folder) => {
        asked.push([setId, folder]);

        return [];
      },
    }),
    partial<MemorySetRepository>({ withId: async () => stored }),
    partial<MemoryRetirementRepository>({}),
    { inTransaction: (work) => work() },
    { now: () => NOW, sleep: async () => undefined },
  );

  await reactions.onApplied({ id: SET, stood: ['queues'], gone: [] });

  return asked;
};

describe('an applied memory set', () => {
  it('settles what any memory set wrote into the folder it sends', async () => {
    expect(await askedFor(memorySet)).toEqual([
      [SET, { workspaceId: WORKSPACE, source: SOURCE }],
    ]);
  });

  it('settles only what was written for it once it was deleted', async () => {
    expect(await askedFor(null)).toEqual([[SET, null]]);
  });

  const standing = setHolding([
    {
      name: MemoryName.of('queues'),
      file: MemoryFile.of({
        content: 'Queues drain.',
        digest: createHash('sha256').update('Queues drain.').digest('hex'),
        body: MemoryBody.of('Queues drain.'),
        repository: null,
        paths: [],
      }),
    },
  ]);
  // What is saved once an apply that removed the file is heard, with the set as it is stored by then.
  const savedWith = async (stored: MemorySet | null): Promise<string[]> => {
    const saved: string[] = [];
    const wishes = wishOpenedIn(PULL_REQUEST);
    const reactions = new MemoryReactions(
      partial<ReviewsPort>({}),
      partial<MemoryProposalSetRepository>({
        writtenTo: async () => [wishes],
        forTaskLocked: async () => wishes,
        save: async (set) => {
          saved.push(...set.proposals.map((each) => `wish ${each.state}`));
        },
      }),
      partial<MemorySetRepository>({ withId: async () => stored }),
      partial<MemoryRetirementRepository>({}),
      { inTransaction: (work) => work() },
      { now: () => NOW, sleep: async () => undefined },
    );

    await reactions.onApplied({ id: SET, stood: [], gone: ['queues'] });

    return saved;
  };

  it('settles what was to delete the file it removed, an accepted wish to forget it', async () => {
    expect(await savedWith(memorySet)).toEqual(['wish merged']);
  });

  it('settles it too once the memory set was deleted', async () => {
    expect(await savedWith(null)).toEqual(['wish merged']);
  });

  it('leaves it open when an apply that removed the file is heard after one that brought it back', async () => {
    expect(await savedWith(standing)).toEqual([]);
  });
});

describe('a closed pull request that retires a memory', () => {
  const file = {
    name: MemoryName.of('queues'),
    file: MemoryFile.of({
      content: 'Queues drain.',
      digest: createHash('sha256').update('Queues drain.').digest('hex'),
      body: MemoryBody.of('Queues drain.'),
      repository: null,
      paths: [],
    }),
  };
  const settledWith = async (stored: MemorySet): Promise<string[]> => {
    const saved: string[] = [];
    const retirement = MemoryRetirement.propose({
      id: MemoryRetirementId.of('retirement_1'),
      set: setHolding([file]),
      revisionId: MemoryRevisionId.of('revision_1'),
      reason: 'It kept not helping.',
      at: NOW,
      latest: null,
    }).opened({ number: 4, url: PULL_REQUEST });
    const reactions = new MemoryReactions(
      partial<ReviewsPort>({}),
      partial<MemoryProposalSetRepository>({ holding: async () => [] }),
      partial<MemorySetRepository>({
        withId: async (id) => (id.equals(SET) ? stored : null),
      }),
      partial<MemoryRetirementRepository>({
        openedIn: async (url) => (url.equals(PULL_REQUEST) ? [retirement] : []),
        withIdLocked: async () => retirement,
        save: async (each) => {
          saved.push(each.standing.kind);
        },
      }),
      { inTransaction: (work) => work() },
      { now: () => NOW, sleep: async () => undefined },
    );

    await reactions.onPullRequestClosed({
      pullRequest: PULL_REQUEST.value,
      merged: false,
      closedAt: null,
    });

    return saved;
  };

  it('keeps the memory while it stands, and has it forgotten once the team removed it', async () => {
    expect(await settledWith(setHolding([file]))).toEqual(['kept']);
    expect(await settledWith(setHolding([]))).toEqual(['forgotten']);
  });
});
