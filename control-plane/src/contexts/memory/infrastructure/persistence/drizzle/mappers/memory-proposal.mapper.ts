import {
  MemoryProposal,
  type MemoryProposalStage,
  type Retiring,
} from '@memory/domain/entities/memory-proposal.entity';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryDecision } from '@memory/domain/value-objects/memory-decision.vo';
import { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { memoryProposal } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

type ProposalRow = typeof memoryProposal.$inferSelect;

const retiringOf = (row: ProposalRow): Retiring | null => {
  if ((row.retires === null) !== (row.retireReason === null)) {
    throw new InconsistentStateError(
      'memory proposal',
      'retires a memory without saying why, or says why without naming it',
    );
  }

  return nonEmpty(row.retires) && nonEmpty(row.retireReason)
    ? { memory: MemoryId.of(row.retires), reason: row.retireReason }
    : null;
};

const proposalStageOf = (row: ProposalRow): MemoryProposalStage => {
  const decision =
    nonEmpty(row.decidedById) && row.decidedAt
      ? MemoryDecision.of({ by: UserId.of(row.decidedById), at: row.decidedAt })
      : null;

  if (row.state === 'proposed' && decision === null) {
    return { kind: 'proposed' };
  }

  if (row.state !== 'proposed' && decision !== null) {
    return { kind: row.state, decision };
  }

  throw new InconsistentStateError(
    'memory proposal',
    'is decided without saying who decided it and when, or says so while still proposed',
  );
};

export const toProposal = (row: ProposalRow): MemoryProposal =>
  MemoryProposal.rehydrate({
    id: MemoryId.of(row.id),
    kind: row.kind,
    body: MemoryBody.of(row.body),
    scope: MemoryScope.of({
      teamId: TeamId.of(row.teamId),
      lineId: row.lineId === null ? null : LineId.of(row.lineId),
      stationId: row.stationId === null ? null : StationId.of(row.stationId),
      repository: nonEmpty(row.repository)
        ? Repository.of(row.repository)
        : null,
      paths: row.paths.map(MemoryPath.of),
    }),
    provenance: MemoryProvenance.of({
      taskId: TaskId.of(row.taskId),
      runId: RunId.of(row.runId),
      steps: row.steps,
      notes: row.notes,
    }),
    source: row.source,
    supersedes: nonEmpty(row.supersedes) ? MemoryId.of(row.supersedes) : null,
    retires: retiringOf(row),
    recordedAt: row.recordedAt,
    stage: proposalStageOf(row),
  });
