import {
  type Forgetting,
  type MemoryAcceptance,
  MemoryProposal,
  type MemoryProposalStage,
  type WrittenMemory,
} from '@memory/domain/entities/memory-proposal.entity';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { memoryProposal } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

type ProposalRow = typeof memoryProposal.$inferSelect;

type ProposalInsert = typeof memoryProposal.$inferInsert;

const forgettingOf = (row: ProposalRow): Forgetting | null =>
  nonEmpty(row.forgets) && nonEmpty(row.forgetReason)
    ? { key: MemoryKey.parse(row.forgets), reason: row.forgetReason }
    : null;

const writtenOf = (row: ProposalRow): WrittenMemory | null =>
  nonEmpty(row.writtenSetId) &&
  nonEmpty(row.writtenName) &&
  nonEmpty(row.pullRequestRepository) &&
  nonEmpty(row.pullRequestUrl)
    ? {
        setId: MemorySetId.of(row.writtenSetId),
        name: MemoryName.of(row.writtenName),
        folder: row.writtenFolder,
        repository: Repository.of(row.pullRequestRepository),
        pullRequest: PullRequestUrl.of(row.pullRequestUrl),
      }
    : null;

const acceptanceOf = (row: ProposalRow): MemoryAcceptance | null =>
  nonEmpty(row.acceptedById) && row.acceptedAt
    ? { by: UserId.of(row.acceptedById), at: row.acceptedAt }
    : null;

const stageOf = (row: ProposalRow): MemoryProposalStage => {
  const written = writtenOf(row);
  const acceptance = acceptanceOf(row);
  const malformed = (): InconsistentStateError =>
    new InconsistentStateError(
      'memory proposal',
      `is ${row.state} without what that state needs`,
    );

  switch (row.state) {
    case 'proposed':
      if (row.acceptedById !== null || row.acceptedAt !== null) {
        throw new InconsistentStateError(
          'memory proposal',
          'is proposed with who accepted it',
        );
      }
      return { kind: 'proposed' };
    case 'accepted':
      if (!acceptance) {
        throw malformed();
      }
      if (written) {
        throw new InconsistentStateError(
          'memory proposal',
          'is accepted with a pull request it was written in',
        );
      }
      return { kind: 'accepted', acceptance, unwritable: row.unwritable };
    case 'opened':
      if (!written || !acceptance) {
        throw malformed();
      }
      return { kind: 'opened', written, acceptance };
    case 'merged':
      if (!written || !row.settledAt || !acceptance) {
        throw malformed();
      }
      return {
        kind: 'merged',
        written,
        at: row.settledAt,
        acceptance,
        applied: row.applied,
      };
    case 'closed':
      if (!row.settledAt) {
        throw malformed();
      }
      return {
        kind: 'closed',
        written,
        at: row.settledAt,
        by: nonEmpty(row.closedById) ? UserId.of(row.closedById) : null,
        acceptance,
      };
  }
};

export const toProposal = (row: ProposalRow): MemoryProposal =>
  MemoryProposal.rehydrate({
    id: MemoryProposalId.of(row.id),
    body: MemoryBody.of(row.body),
    scope: MemoryScope.of({
      teamId: TeamId.of(row.teamId),
      lineId: row.lineId === null ? null : LineId.of(row.lineId),
      stationId: row.stationId === null ? null : StationId.of(row.stationId),
      repository: nonEmpty(row.repository)
        ? Repository.of(row.repository)
        : null,
      paths: row.paths.flatMap((each) => MemoryPath.parsed(each) ?? []),
    }),
    provenance: MemoryProvenance.of({
      taskId: TaskId.of(row.taskId),
      runId: RunId.of(row.runId),
      steps: row.steps,
      notes: row.notes,
      fromAnswer: row.fromAnswer,
    }),
    forgets: forgettingOf(row),
    recordedAt: row.recordedAt,
    stage: stageOf(row),
  });

export const proposalRowOf = (
  setId: string,
  proposal: MemoryProposal,
  position: number,
): ProposalInsert => {
  const { stage, written, acceptance } = proposal;

  return {
    id: proposal.id.value,
    setId,
    position,
    body: proposal.body.value,
    teamId: proposal.scope.teamId.value,
    lineId: proposal.scope.lineId?.value ?? null,
    stationId: proposal.scope.stationId?.value ?? null,
    repository: proposal.scope.repository?.value ?? null,
    paths: proposal.scope.paths.map((path) => path.value),
    taskId: proposal.provenance.taskId.value,
    runId: proposal.provenance.runId.value,
    steps: [...proposal.provenance.steps],
    notes: [...proposal.provenance.notes],
    fromAnswer: proposal.provenance.fromAnswer,
    forgets: proposal.forgets?.key.value ?? null,
    forgetReason: proposal.forgets?.reason ?? null,
    recordedAt: proposal.recordedAt,
    state: stage.kind,
    pullRequestRepository: written?.repository.value ?? null,
    pullRequestUrl: written?.pullRequest.value ?? null,
    writtenSetId: written?.setId.value ?? null,
    writtenName: written?.name.value ?? null,
    writtenFolder: written?.folder ?? null,
    applied: stage.kind === 'merged' && stage.applied,
    settledAt: proposal.settledAt,
    closedById: stage.kind === 'closed' ? (stage.by?.value ?? null) : null,
    acceptedById: acceptance?.by.value ?? null,
    acceptedAt: acceptance?.at ?? null,
    unwritable: proposal.waitsForFolder,
  };
};
