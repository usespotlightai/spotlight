import { createHash } from 'node:crypto';

import { MemoryReactions } from '@memory/application/events/handlers/memory-reactions.handler';
import type { ReviewsPort } from '@memory/application/ports/reviews.port';
import { MemoryRetirement } from '@memory/domain/aggregates/memory-retirement.aggregate';
import {
  MemorySet,
  type NamedMemoryFile,
} from '@memory/domain/aggregates/memory-set.aggregate';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryRetirementId } from '@memory/domain/value-objects/memory-retirement-id.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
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
    partial<MemoryRetirementRepository>({
      openedFor: async () => [],
    }),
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

  it('leaves a retirement open when an apply that removed its file is heard after one that brought the file back', async () => {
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
    const opened = MemoryRetirement.propose({
      id: MemoryRetirementId.of('retirement_1'),
      set: standing,
      revisionId: MemoryRevisionId.of('revision_1'),
      reason: 'It kept not helping.',
      at: NOW,
      latest: null,
    }).opened({
      number: 4,
      url: PullRequestUrl.of('https://github.com/acme/handbook/pull/4'),
    });
    const kinds = async (stored: MemorySet): Promise<string[]> => {
      const saved: string[] = [];
      const reactions = new MemoryReactions(
        partial<ReviewsPort>({}),
        partial<MemoryProposalSetRepository>({ writtenTo: async () => [] }),
        partial<MemorySetRepository>({ withId: async () => stored }),
        partial<MemoryRetirementRepository>({
          openedFor: async () => [opened],
          withIdLocked: async () => opened,
          save: async (retirement) => {
            saved.push(retirement.stage.kind);
          },
        }),
        { inTransaction: (work) => work() },
        { now: () => NOW, sleep: async () => undefined },
      );

      await reactions.onApplied({ id: SET, stood: [], gone: ['queues'] });

      return saved;
    };

    expect(await kinds(standing)).toEqual([]);
    expect(await kinds(memorySet)).toEqual(['merged']);
  });
});
