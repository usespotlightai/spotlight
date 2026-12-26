import type { JudgeProposal } from '@replays/domain/aggregates/judge-proposal.aggregate';
import type { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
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

  // Every proposal held at the station, newest first: one, or more where holds from before one ended the others.
  allHeldAt(stationId: StationId): Promise<readonly JudgeProposal[]>;

  madeFrom(stationId: StationId, evidence: string): Promise<boolean>;

  // The proposals Spotlight declined as no better at the station on this replay, newest first.
  noBetterOn(
    stationId: StationId,
    replayId: ReplayId,
  ): Promise<readonly JudgeProposal[]>;

  // The drafts people took at the station from this evidence, oldest first. A take after a failed pull request adds its number to the evidence: "<evidence>#1".
  drafts(
    stationId: StationId,
    evidence: string,
  ): Promise<readonly JudgeProposal[]>;

  // The proofs Spotlight started at the station since then; drafts cost no judge session, so they are not counted.
  startedAtSince(stationId: StationId, since: Date): Promise<number>;

  ofLineStartedSince(
    lineId: LineId,
    since: Date,
  ): Promise<readonly JudgeProposal[]>;

  // Throws JudgeProposalExistsError where the station has a proposal made from the same evidence.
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
