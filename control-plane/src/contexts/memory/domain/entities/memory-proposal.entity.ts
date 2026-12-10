import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { MemoryAlreadyDecidedError } from '@memory/domain/exceptions/memory-already-decided.error';
import {
  MEMORY_PROPOSAL_LIFECYCLE,
  type MemoryProposalState,
} from '@memory/domain/lifecycles/memory-proposal.lifecycle';
import type { MemoryBody } from '@memory/domain/value-objects/memory-body';
import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import type { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import type { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import type { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const MAX_REASON = 500;

export const forgetReasonOf = (raw: string): string => {
  const reason = raw.trim();

  if (!reason || reason.length > MAX_REASON) {
    throw new InvalidMemoryError(
      `says why to forget a memory in at most ${MAX_REASON} characters`,
    );
  }

  return reason;
};

/** Where a proposal was written: a file of a memory set, in the pull request of the set's source repository. */
export interface WrittenMemory {
  readonly setId: MemorySetId;
  readonly name: MemoryName;
  readonly repository: Repository;
  readonly pullRequest: PullRequestUrl;
}

export type MemoryProposalStage = StateOf<
  MemoryProposalState,
  {
    proposed: object;
    opened: { written: WrittenMemory };
    merged: { written: WrittenMemory; at: Date };
    closed: { written: WrittenMemory | null; at: Date; by: UserId | null };
  }
>;

export interface Forgetting {
  readonly key: MemoryKey;
  readonly reason: string;
}

/**
 * What a run asked the team to remember, or to forget. It waits to be written into a pull request of the folder
 * its memory set sends, and settles when that pull request merges or closes. With no folder to write to, it waits
 * for a person to copy it into their configuration, or to reject it.
 */
export class MemoryProposal {
  private constructor(
    readonly id: MemoryProposalId,
    readonly body: MemoryBody,
    readonly scope: MemoryScope,
    readonly provenance: MemoryProvenance,
    readonly forgets: Forgetting | null,
    readonly recordedAt: Date,
    readonly stage: MemoryProposalStage,
  ) {}

  static remembering(input: {
    id: MemoryProposalId;
    body: MemoryBody;
    scope: MemoryScope;
    provenance: MemoryProvenance;
    recordedAt: Date;
  }): MemoryProposal {
    return new MemoryProposal(
      input.id,
      input.body,
      input.scope,
      input.provenance,
      null,
      input.recordedAt,
      { kind: 'proposed' },
    );
  }

  static forgetting(input: {
    id: MemoryProposalId;
    forgotten: {
      readonly key: MemoryKey;
      readonly body: MemoryBody;
      readonly scope: MemoryScope;
    };
    reason: string;
    provenance: MemoryProvenance;
    recordedAt: Date;
  }): MemoryProposal {
    return new MemoryProposal(
      input.id,
      input.forgotten.body,
      input.forgotten.scope,
      input.provenance,
      { key: input.forgotten.key, reason: forgetReasonOf(input.reason) },
      input.recordedAt,
      { kind: 'proposed' },
    );
  }

  static rehydrate(input: {
    id: MemoryProposalId;
    body: MemoryBody;
    scope: MemoryScope;
    provenance: MemoryProvenance;
    forgets: Forgetting | null;
    recordedAt: Date;
    stage: MemoryProposalStage;
  }): MemoryProposal {
    return new MemoryProposal(
      input.id,
      input.body,
      input.scope,
      input.provenance,
      input.forgets,
      input.recordedAt,
      input.stage,
    );
  }

  get state(): MemoryProposalState {
    return this.stage.kind;
  }

  get written(): WrittenMemory | null {
    return this.stage.kind === 'proposed' ? null : this.stage.written;
  }

  /** Waiting on a person: not yet written, or in a pull request still open. */
  get pending(): boolean {
    return this.stage.kind === 'proposed' || this.stage.kind === 'opened';
  }

  get settledAt(): Date | null {
    return this.stage.kind === 'merged' || this.stage.kind === 'closed'
      ? this.stage.at
      : null;
  }

  proposedIn(runId: RunId): boolean {
    return this.pending && this.provenance.runId.equals(runId);
  }

  matches(other: MemoryProposal): boolean {
    if (this.forgets || other.forgets) {
      return Boolean(
        this.forgets &&
        other.forgets &&
        this.forgets.key.equals(other.forgets.key),
      );
    }

    return this.body.equals(other.body);
  }

  writtenTo(setId: MemorySetId, name: MemoryName): boolean {
    const { written } = this;

    return (
      written !== null &&
      written.setId.equals(setId) &&
      written.name.equals(name)
    );
  }

  inPullRequest(url: PullRequestUrl): boolean {
    return this.written?.pullRequest.equals(url) ?? false;
  }

  opened(written: WrittenMemory): MemoryProposal {
    return this.moved({
      kind: MEMORY_PROPOSAL_LIFECYCLE.next('open', this.state, () =>
        this.alreadyDecided(),
      ),
      written,
    });
  }

  /** Takes it back out of the pull request it was written into, to wait to be written again. */
  withdrawn(): MemoryProposal {
    if (this.stage.kind !== 'opened') {
      throw this.alreadyDecided();
    }

    return this.moved({
      kind: MEMORY_PROPOSAL_LIFECYCLE.next('withdraw', this.stage.kind),
    });
  }

  merged(at: Date): MemoryProposal {
    const { stage } = this;

    if (stage.kind !== 'opened') {
      throw this.alreadyDecided();
    }

    return this.moved({
      kind: MEMORY_PROPOSAL_LIFECYCLE.next('merge', stage.kind),
      written: stage.written,
      at,
    });
  }

  closed(at: Date, by: UserId | null): MemoryProposal {
    return this.moved({
      kind: MEMORY_PROPOSAL_LIFECYCLE.next('close', this.state, () =>
        this.alreadyDecided(),
      ),
      written: this.written,
      at,
      by,
    });
  }

  private alreadyDecided(): MemoryAlreadyDecidedError {
    return new MemoryAlreadyDecidedError(this.id.value, this.state);
  }

  private moved(stage: MemoryProposalStage): MemoryProposal {
    return new MemoryProposal(
      this.id,
      this.body,
      this.scope,
      this.provenance,
      this.forgets,
      this.recordedAt,
      stage,
    );
  }
}
