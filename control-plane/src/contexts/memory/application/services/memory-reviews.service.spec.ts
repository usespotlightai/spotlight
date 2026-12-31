import type { PeoplePort } from '@memory/application/ports/people.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type {
  RememberedRun,
  WorkPort,
} from '@memory/application/ports/work.port';
import type { MemoryDrafts } from '@memory/application/services/memory-drafts.service';
import { MemoryReviews } from '@memory/application/services/memory-reviews.service';
import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryPullRequests } from '@memory/domain/value-objects/memory-pull-request.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');
const TASK = TaskId.of('task_1');
const RUN = RunId.of('run_1');
const ADA = UserId.of('user_1');
const NOTED = new Date('2026-12-10T09:00:00Z');
const REMOVED = new Date('2026-12-12T09:00:00Z');

const wish = (id: string, key: string): MemoryProposal =>
  MemoryProposal.forgetting({
    id: MemoryProposalId.of(id),
    forgotten: {
      key: MemoryKey.parse(key),
      body: MemoryBody.of('Queues drain.'),
      scope: MemoryScope.of({ teamId: TEAM }),
    },
    reason: 'The queue is gone.',
    provenance: MemoryProvenance.of({
      taskId: TASK,
      runId: RUN,
      steps: [1],
      notes: [],
    }),
    recordedAt: NOTED,
  }).accepted(ADA, NOTED);

const reviewed = (
  proposals: readonly MemoryProposal[],
  workedOn: TaskId | null = TASK,
) => {
  const reviews = new MemoryReviews(
    partial<WorkPort>({
      run: async (id) => partial<RememberedRun>({ id, taskId: workedOn }),
      reasoning: async () => [],
      notesOf: async () => [],
      harnessOf: async () => null,
    }),
    partial<PeoplePort>({ find: async () => null }),
    partial<MemoryDrafts>({
      teamOf: async (teamId) => ({ teamId, key: 'core', sets: [], lines: [] }),
      placementsOf: async () => [],
      draftOf: () => partial<ReturnType<MemoryDrafts['draftOf']>>({ text: '' }),
    }),
    // The memory queues stood until the team removed it; uploads stands.
    partial<StandingMemoriesPort>({
      withKeys: async (teamId, keys, asOf) =>
        teamId.equals(TEAM)
          ? keys
              .filter(
                ({ value }) =>
                  value === 'uploads' ||
                  (value === 'queues' && asOf !== null && asOf < REMOVED),
              )
              .map((key) => partial<StandingMemory>({ key }))
          : [],
    }),
    {
      standingLike: async () => [
        partial<StandingMemory>({
          key: MemoryKey.parse('uploads'),
          body: MemoryBody.of('Uploads retry.'),
        }),
      ],
    },
  );
  const set = MemoryProposalSet.rehydrate({
    id: MemoryProposalSetId.of('proposals_1'),
    taskId: TASK,
    workspaceId: WorkspaceId.of('ws_1'),
    proposals,
    pullRequests: MemoryPullRequests.of([]),
    job: null,
    version: 1,
    discarded: false,
    failures: [],
  });

  return reviews.proposals(set, set.proposals, RUN);
};

const endingsOf = async (
  proposals: readonly MemoryProposal[],
): Promise<unknown> =>
  (await reviewed(proposals)).map((each) => [each.id, each.state, each.ending]);

const fromNotes = (...notes: readonly number[]): MemoryProposal =>
  MemoryProposal.remembering({
    id: MemoryProposalId.of('from_notes'),
    body: MemoryBody.of('Uploads retry twice.'),
    scope: MemoryScope.of({ teamId: TEAM }),
    provenance: MemoryProvenance.of({
      taskId: TASK,
      runId: RUN,
      steps: [],
      notes,
    }),
    recordedAt: NOTED,
  });

describe('MemoryReviews', () => {
  it('says whether the team changed or removed a memory first by whether it stood when Spotlight let the wish go', async () => {
    const later = new Date(REMOVED.getTime() + 1);
    const before = new Date(REMOVED.getTime() - 1);

    expect(
      await endingsOf([
        wish('gone', 'queues').closed(REMOVED, null),
        wish('gone-later', 'queue-2').closed(later, null),
        wish('rewritten', 'uploads').closed(later, null),
      ]),
    ).toEqual([
      ['gone', 'closed', 'removed_by_team'],
      ['gone-later', 'closed', 'removed_by_team'],
      ['rewritten', 'closed', 'changed_by_team'],
    ]);
    expect(
      await endingsOf([wish('rewritten', 'queues').closed(before, null)]),
    ).toEqual([['rewritten', 'closed', 'changed_by_team']]);
  });

  it('asks nothing of the memories for one that still waits', async () => {
    expect(await endingsOf([wish('waiting', 'queues')])).toEqual([
      ['waiting', 'accepted', null],
    ]);
  });

  it('names the answer, and what the team has on it, only when an agent proposed it in a chat', async () => {
    expect(await reviewed([fromNotes(4)], null)).toMatchObject([
      { restsOn: 'answer', alike: [{ key: 'uploads' }] },
    ]);
    expect(await reviewed([fromNotes(2, 4)])).toMatchObject([
      { restsOn: 'run', alike: [] },
    ]);
  });
});
