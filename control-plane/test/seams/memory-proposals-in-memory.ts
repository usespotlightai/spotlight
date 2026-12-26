// The proposals of one task, stored in memory, with two memories a run asked the team to remember.
import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemoryProposalSetVersionConflictError } from '@memory/domain/exceptions/memory-proposal-set-version-conflict.error';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

import { HANDBOOK } from './memory-host';

const WORKSPACE = WorkspaceId.of('ws_1');
export const TEAM = TeamId.of('team_1');
export const TASK = TaskId.of('task_1');
export const RUN = RunId.of('run_1');
export const PERSON = UserId.of('user_1');
export const BEGUN = new Date('2026-12-01T00:00:00Z');

export const NAMES = ['one', 'two'] as const;

export type Name = (typeof NAMES)[number];

// The folder the team's memories go in, which Spotlight may write to or not.
export const memorySetOf = (writable: boolean): MemorySet =>
  MemorySet.create({
    id: MemorySetId.of('set_1'),
    workspaceId: WORKSPACE,
    teamId: TEAM,
    keys: { line: null, station: null },
    source: MemorySetSource.of({ repository: HANDBOOK, path: 'memory' }),
    writable,
    files: [],
    lines: [],
    revisions: () => MemoryRevisionId.of('revision_1'),
    at: BEGUN,
    by: ChangeActor.spotlight(WORKSPACE),
  });

export const decisionOn = (
  name: Name,
): { runId: RunId; id: MemoryProposalId; by: UserId; at: Date } => ({
  runId: RUN,
  id: MemoryProposalId.of(name),
  by: PERSON,
  at: BEGUN,
});

const proposalOf = (name: Name): MemoryProposal =>
  MemoryProposal.remembering({
    id: MemoryProposalId.of(name),
    body: MemoryBody.of(name),
    scope: MemoryScope.of({ teamId: TEAM }),
    provenance: MemoryProvenance.of({
      taskId: TASK,
      runId: RUN,
      steps: [1],
      notes: [],
    }),
    recordedAt: BEGUN,
  });

const written = (set: MemoryProposalSet): MemoryProposalSet =>
  MemoryProposalSet.rehydrate({
    id: set.id,
    taskId: set.taskId,
    workspaceId: set.workspaceId,
    proposals: set.proposals,
    pullRequests: set.pullRequests,
    job: set.job,
    version: set.version + 1,
    discarded: set.isDiscarded,
    failures: set.failures,
  });

const bothProposed = (): MemoryProposalSet =>
  written(
    NAMES.reduce<MemoryProposalSet>(
      (set, name) => set.remember(proposalOf(name)),
      MemoryProposalSet.create({
        id: MemoryProposalSetId.of('proposals_1'),
        taskId: TASK,
        workspaceId: WORKSPACE,
      }),
    ),
  );

export interface StoredProposals {
  readonly now: MemoryProposalSet | null;
  readonly repository: MemoryProposalSetRepository;
  // Stores what the change makes of the set, while there is one.
  readonly changed: (
    change: (set: MemoryProposalSet) => MemoryProposalSet,
  ) => Promise<void>;
}

export const storedProposals = (): StoredProposals => {
  let stored: MemoryProposalSet | null = bothProposed();
  const when = (
    holds: (set: MemoryProposalSet) => boolean,
  ): readonly MemoryProposalSet[] => (stored && holds(stored) ? [stored] : []);
  const repository = partial<MemoryProposalSetRepository>({
    nextDueJob: async (now) => (stored?.isDue(now) ? stored : null),
    withId: async () => stored,
    forTask: async () => stored,
    forTaskLocked: async () => stored,
    writtenTo: async () => when(() => true),
    holding: async (url) => when((set) => set.pullRequests.holds(url)),
    stalled: async () => when((set) => set.stalled),
    withOpenPullRequests: async () =>
      when((set) => set.pullRequests.open.length > 0),
    waitingForFolderIn: async () =>
      when((set) =>
        set.proposals.some(
          (each) =>
            each.waitsForFolder ||
            (each.state === 'accepted' && set.hasPendingJob),
        ),
      ),
    save: async (set) => {
      if (stored === null || stored.version !== set.version) {
        throw new MemoryProposalSetVersionConflictError(set.id.value);
      }

      stored = set.isDeleted ? null : written(set);
    },
  });

  return {
    get now(): MemoryProposalSet | null {
      return stored;
    },
    repository,
    changed: async (change) => {
      if (stored) {
        await repository.save(change(stored));
      }
    },
  };
};

export const QUIET = partial<LoggerPort>({
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
});
