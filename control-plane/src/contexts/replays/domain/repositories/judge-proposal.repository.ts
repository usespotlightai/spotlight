import type { JudgeProposal } from '@replays/domain/aggregates/judge-proposal.aggregate';
import type { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface JudgeProposalRepository {
  find(id: JudgeProposalId): Promise<JudgeProposal | null>;

  // The newest proposal that asked for this run to be marked.
  marking(run: RunId): Promise<JudgeProposal | null>;

  provingAt(stationId: StationId): Promise<JudgeProposal | null>;

  // The newest proposal held for want of work people sent back (R11-P3-20).
  heldAt(stationId: StationId): Promise<JudgeProposal | null>;

  madeFrom(stationId: StationId, evidence: string): Promise<boolean>;

  // The proposal made from this evidence at the station, such as a draft a person took.
  ofEvidence(
    stationId: StationId,
    evidence: string,
  ): Promise<JudgeProposal | null>;

  startedAtSince(stationId: StationId, since: Date): Promise<number>;

  ofLineStartedSince(
    lineId: LineId,
    since: Date,
  ): Promise<readonly JudgeProposal[]>;

  add(proposal: JudgeProposal): Promise<void>;

  save(proposal: JudgeProposal): Promise<void>;

  ofTeam(teamId: TeamId): Promise<readonly JudgeProposal[]>;
}

// What one judge session marking a proposal's claims cost.
export interface JudgeProposalSpend {
  readonly workspaceId: WorkspaceId;
  readonly purpose: string;
  readonly key: string;
  readonly proposalId: JudgeProposalId;
  readonly spent: Money;
  readonly at: Date;
}

export interface JudgeProposalSpendRepository {
  // One spend a session: a later report of the session replaces the earlier one.
  record(spend: JudgeProposalSpend): Promise<void>;

  ofProposals(
    ids: readonly JudgeProposalId[],
  ): Promise<readonly JudgeProposalSpend[]>;
}
