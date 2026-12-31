// The proposals of one task, stored in memory, with two memories a run asked the team to remember.
import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemoryProposalSetAlreadyOpenError } from '@memory/domain/exceptions/memory-proposal-set-already-open.error';
import { MemoryProposalSetVersionConflictError } from '@memory/domain/exceptions/memory-proposal-set-version-conflict.error';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

import { HANDBOOK, HOST_WORKSPACE } from './memory-host';

export const TEAM = TeamId.of('team_1');
export const TASK = TaskId.of('task_1');
export const PERSON = UserId.of('user_1');
export const BEGUN = new Date('2026-12-01T00:00:00Z');

export const NAMES = ['one', 'two'] as const;

export type Name = (typeof NAMES)[number];

// Each was proposed by a run of its own.
export const RUNS = {
  one: RunId.of('run_1'),
  two: RunId.of('run_2'),
} as const satisfies Record<Name, RunId>;

export const idOf = (name: Name): MemoryProposalId =>
  MemoryProposalId.of(`proposal_${name}`);

// The folder the team's memories go in, which Spotlight may write to or not.
const memorySetOf = (writable: boolean): MemorySet =>
  MemorySet.create({
    id: MemorySetId.of('set_1'),
    workspaceId: HOST_WORKSPACE,
    teamId: TEAM,
    keys: { line: null, station: null },
    source: MemorySetSource.of({ repository: HANDBOOK, path: 'memory' }),
    writable,
    files: [],
    lines: [],
    revisions: () => MemoryRevisionId.of('revision_1'),
    at: BEGUN,
    by: ChangeActor.spotlight(HOST_WORKSPACE),
  });

export const decisionOn = (
  name: Name,
  at = BEGUN,
): { runId: RunId; id: MemoryProposalId; by: UserId; at: Date } => ({
  runId: RUNS[name],
  id: idOf(name),
  by: PERSON,
  at,
});

const proposalOf = (name: Name): MemoryProposal =>
  MemoryProposal.remembering({
    id: idOf(name),
    body: MemoryBody.of(name),
    scope: MemoryScope.of({ teamId: TEAM }),
    provenance: MemoryProvenance.of({
      taskId: TASK,
      runId: RUNS[name],
      steps: [1],
      notes: [],
    }),
    recordedAt: BEGUN,
  });

const readBack = (
  set: MemoryProposalSet,
  version: number,
  job = set.job,
): MemoryProposalSet =>
  MemoryProposalSet.rehydrate({
    id: set.id,
    taskId: set.taskId,
    workspaceId: set.workspaceId,
    proposals: set.proposals,
    pullRequests: set.pullRequests,
    job,
    version,
    discarded: set.isDiscarded,
    failures: set.failures,
  });

const bothProposed = (): MemoryProposalSet =>
  readBack(
    NAMES.reduce<MemoryProposalSet>(
      (set, name) => set.remember(proposalOf(name)),
      MemoryProposalSet.create({
        id: MemoryProposalSetId.of('proposals_1'),
        taskId: TASK,
        workspaceId: HOST_WORKSPACE,
      }),
    ),
    1,
  );

export interface StoredProposals {
  readonly now: MemoryProposalSet | null;
  readonly repository: MemoryProposalSetRepository;
  // Stores what the change makes of the set, while there is one.
  readonly changed: (
    change: (set: MemoryProposalSet) => MemoryProposalSet,
  ) => Promise<void>;
  // Something of the task is to be written, so its pull request is drafted.
  readonly asksForADraft: () => Promise<void>;
}

export const storedProposals = (
  begun: MemoryProposalSet | null = bothProposed(),
): StoredProposals => {
  let stored: MemoryProposalSet | null = begun;
  const when = (
    holds: (set: MemoryProposalSet) => boolean,
  ): readonly MemoryProposalSet[] =>
    stored && holds(stored) ? [readBack(stored, stored.version)] : [];
  const one = (
    holds: (set: MemoryProposalSet) => boolean,
  ): MemoryProposalSet | null => firstOf(when(holds)) ?? null;
  const repository = partial<MemoryProposalSetRepository>({
    nextDueJob: async (now) => one((set) => set.isDue(now)),
    withId: async (id) => one((set) => set.id.equals(id)),
    forTask: async (taskId) => one((set) => set.taskId.equals(taskId)),
    forTaskLocked: async (taskId) => one((set) => set.taskId.equals(taskId)),
    writtenTo: async (setId, folder) =>
      when((set) =>
        set.proposals.some(
          (each) =>
            each.awaitsApply &&
            each.writtenIn({ id: setId, source: folder?.source ?? null }),
        ),
      ),
    holding: async (url) => when((set) => set.pullRequests.holds(url)),
    stalled: async () => when((set) => set.stalled),
    withOpenPullRequests: async () =>
      when((set) => set.pullRequests.open.length > 0),
    pendingIn: async (teamId) =>
      when((set) =>
        set.proposals.some(
          (each) => each.pending && each.scope.teamId.equals(teamId),
        ),
      ),
    waitingForFolderIn: async (teamId) =>
      when((set) =>
        set.proposals.some(
          (each) =>
            each.scope.teamId.equals(teamId) &&
            (each.waitsForFolder ||
              (each.state === 'accepted' && set.hasPendingJob)),
        ),
      ),
    add: async (set) => {
      if (stored !== null) {
        throw new MemoryProposalSetAlreadyOpenError(set.taskId.value);
      }

      stored = readBack(set, set.version + 1);
    },
    save: async (set) => {
      if (stored === null || stored.version !== set.version) {
        throw new MemoryProposalSetVersionConflictError(set.id.value);
      }

      stored = set.isDeleted ? null : readBack(set, set.version + 1);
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
    asksForADraft: async () => {
      stored =
        stored && readBack(stored, stored.version + 1, PendingJob.fresh());
    },
  };
};

// The team's memory sets, asked by the team or by the folder they send.
export const memorySetsOf = (writable: () => boolean): MemorySetRepository =>
  partial<MemorySetRepository>({
    ofTeam: async (teamId) =>
      teamId.equals(TEAM) ? [memorySetOf(writable())] : [],
    sending: async (folder) =>
      [memorySetOf(writable())].filter(
        (each) =>
          each.workspaceId.equals(folder.workspaceId) &&
          each.source?.equals(folder.source),
      ),
  });

export const QUIET = partial<LoggerPort>({
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
});
