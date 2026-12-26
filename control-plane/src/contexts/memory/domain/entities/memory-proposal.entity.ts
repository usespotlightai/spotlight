import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { MemoryAlreadyDecidedError } from '@memory/domain/exceptions/memory-already-decided.error';
import {
  MEMORY_PROPOSAL_LIFECYCLE,
  type MemoryProposalState,
} from '@memory/domain/lifecycles/memory-proposal.lifecycle';
import type { MemoryBody } from '@memory/domain/value-objects/memory-body';
import type { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import type { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import type { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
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

/**
 * Where a proposal was written: a file of the folder a memory set sent, in the pull request of its repository. The
 * folder is null for one written before Spotlight noted it.
 */
export interface WrittenMemory {
  readonly setId: MemorySetId;
  readonly name: MemoryName;
  readonly folder: string | null;
  readonly repository: Repository;
  readonly pullRequest: PullRequestUrl;
}

/** A memory set as what is written into its folder knows it. */
export interface SendingSet {
  readonly id: MemorySetId;
  readonly source: MemorySetSource | null;
}

/** Who accepted a proposal to be written into a pull request, and when. */
export interface MemoryAcceptance {
  readonly by: UserId;
  readonly at: Date;
}

export type MemoryProposalStage = StateOf<
  MemoryProposalState,
  {
    proposed: object;
    accepted: { acceptance: MemoryAcceptance; unwritable: boolean };
    opened: { written: WrittenMemory; acceptance: MemoryAcceptance };
    merged: {
      /** Null for one that forgets a memory the team removed itself. */
      written: WrittenMemory | null;
      at: Date;
      acceptance: MemoryAcceptance;
      applied: boolean;
    };
    closed: {
      written: WrittenMemory | null;
      at: Date;
      by: UserId | null;
      acceptance: MemoryAcceptance | null;
    };
  }
>;

/** What the team did first to a memory a person agreed to forget. */
export type TeamFirst = 'changed' | 'removed';

export const MEMORY_PROPOSAL_ENDINGS = [
  /** Its pull request merged. */
  'merged',
  /** The team removed the memory it forgets before Spotlight did. */
  'removed_by_team',
  /** The team changed the memory it forgets, so Spotlight left it as it is. */
  'changed_by_team',
  /** A person dismissed it in Spotlight. */
  'dismissed',
  /** Its pull request closed without merging, or its task was deleted. */
  'closed',
] as const;

/** Why a proposal is settled. */
export type MemoryProposalEnding = (typeof MEMORY_PROPOSAL_ENDINGS)[number];

export interface Forgetting {
  readonly key: MemoryKey;
  readonly reason: string;
}

/**
 * What a run asked the team to remember, or to forget. It waits for a person to accept or dismiss it. Once accepted,
 * it waits to be written into a pull request of the folder its memory set sends, and settles when that pull request
 * merges or closes. With no folder to write to, it stays accepted for a person to copy into their configuration.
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
    const { stage } = this;

    return stage.kind === 'proposed' || stage.kind === 'accepted'
      ? null
      : stage.written;
  }

  /** Who accepted it to be written, and when; null while proposed, or when closed before it was accepted. */
  get acceptance(): MemoryAcceptance | null {
    return this.stage.kind === 'proposed' ? null : this.stage.acceptance;
  }

  /** Not settled yet: proposed, accepted, or in a pull request still open. */
  get pending(): boolean {
    return (
      this.stage.kind === 'proposed' ||
      this.stage.kind === 'accepted' ||
      this.stage.kind === 'opened'
    );
  }

  /** Waiting for a person to accept or dismiss it. */
  get undecided(): boolean {
    return this.stage.kind === 'proposed';
  }

  /** Its text, repository and paths are those of the file: for one that forgets, what the person saw still stands. */
  says(file: MemoryFile): boolean {
    const { teamId, lineId, stationId } = this.scope;

    return (
      file.body.equals(this.body) &&
      MemoryScope.of({
        teamId,
        lineId,
        stationId,
        repository: file.repository,
        paths: file.paths,
      }).equals(this.scope)
    );
  }

  /** Accepted, but no memory set of its team takes it: it waits to be copied by hand, or for a writable folder. */
  get waitsForFolder(): boolean {
    return this.stage.kind === 'accepted' && this.stage.unwritable;
  }

  /** Accepted and not written yet, with a memory set to take it as far as the last drafting knew. */
  get unwritten(): boolean {
    return this.stage.kind === 'accepted' && !this.stage.unwritable;
  }

  /** Accepted, so a drafting writes it into a pull request: not written yet, or in one still open. */
  get toWrite(): boolean {
    return this.stage.kind === 'accepted' || this.stage.kind === 'opened';
  }

  /** Written, and no apply has brought it into its folder's memory sets yet: its pull request is open, or merged. */
  get awaitsApply(): boolean {
    return (
      this.stage.kind === 'opened' ||
      (this.stage.kind === 'merged' && !this.stage.applied)
    );
  }

  /**
   * Keeps the name it was written under from any other memory of its folder: while its pull request is open, and once
   * merged until an apply brings the file in, when the memory sets hold the name themselves. A merged one that
   * forgets keeps none, as it leaves no file.
   */
  get reservesName(): boolean {
    return (
      this.awaitsApply &&
      (this.stage.kind === 'opened' || this.forgets === null)
    );
  }

  get settledAt(): Date | null {
    return this.stage.kind === 'merged' || this.stage.kind === 'closed'
      ? this.stage.at
      : null;
  }

  get ending(): MemoryProposalEnding | null {
    const { stage } = this;

    switch (stage.kind) {
      case 'merged':
        return stage.written ? 'merged' : 'removed_by_team';
      case 'closed':
        if (stage.by) {
          return 'dismissed';
        }
        return this.forgets && stage.acceptance && !stage.written
          ? 'changed_by_team'
          : 'closed';
      case 'proposed':
      case 'accepted':
      case 'opened':
        return null;
    }
  }

  undecidedIn(runId: RunId): boolean {
    return this.undecided && this.provenance.runId.equals(runId);
  }

  pendingIn(runId: RunId): boolean {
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

  /**
   * Written into the folder this memory set sends now, whichever set sent it then. A set that moved to another folder
   * no longer sends what was written for it before. Only where a folder is not known, as the set sends none or
   * Spotlight had not noted it, does it go by the set it was written for, and by the repository when there is one.
   */
  writtenIn(set: SendingSet): boolean {
    const { written } = this;

    if (!written) {
      return false;
    }

    const { source } = set;
    const forSet = written.setId.equals(set.id);

    if (!source) {
      return forSet;
    }

    return (
      written.repository.equals(source.repository) &&
      (written.folder === null ? forSet : written.folder === source.path)
    );
  }

  inPullRequest(url: PullRequestUrl): boolean {
    return this.written?.pullRequest.equals(url) ?? false;
  }

  /** A person accepts it, so the next drafting writes it into a pull request. */
  accepted(by: UserId, at: Date): MemoryProposal {
    return this.moved({
      kind: MEMORY_PROPOSAL_LIFECYCLE.next('accept', this.state, () =>
        this.alreadyDecided(),
      ),
      acceptance: { by, at },
      unwritable: false,
    });
  }

  /** Notes whether the last drafting found no memory set to write this accepted proposal to. */
  unwritableAs(unwritable: boolean): MemoryProposal {
    const { stage } = this;

    if (stage.kind !== 'accepted') {
      throw this.alreadyDecided();
    }

    return stage.unwritable === unwritable
      ? this
      : this.moved({ ...stage, unwritable });
  }

  opened(written: WrittenMemory): MemoryProposal {
    const { stage } = this;

    if (stage.kind !== 'accepted' && stage.kind !== 'opened') {
      throw this.alreadyDecided();
    }

    return this.moved({
      kind: MEMORY_PROPOSAL_LIFECYCLE.next('open', stage.kind),
      written,
      acceptance: stage.acceptance,
    });
  }

  /** Takes it back out of the pull request it was written into, to wait, still accepted, to be written again. */
  withdrawn(): MemoryProposal {
    const { stage } = this;

    if (stage.kind !== 'opened') {
      throw this.alreadyDecided();
    }

    return this.moved({
      kind: MEMORY_PROPOSAL_LIFECYCLE.next('withdraw', stage.kind),
      acceptance: stage.acceptance,
      unwritable: false,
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
      acceptance: stage.acceptance,
      applied: false,
    });
  }

  /** An apply brought in what it wrote, or took out what it forgets, whether or not its merge was heard of before. */
  applied(at: Date): MemoryProposal {
    const { stage } = this.stage.kind === 'merged' ? this : this.merged(at);

    if (stage.kind !== 'merged') {
      throw this.alreadyDecided();
    }

    return this.moved({ ...stage, applied: true });
  }

  /** The team removed the memory it forgets first, so there is nothing left to write or to apply. */
  removedByTeam(at: Date): MemoryProposal {
    const { stage } = this;

    if (stage.kind !== 'accepted' || !this.forgets) {
      throw this.alreadyDecided();
    }

    return this.moved({
      kind: MEMORY_PROPOSAL_LIFECYCLE.next('forget', stage.kind),
      written: null,
      at,
      acceptance: stage.acceptance,
      applied: true,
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
      acceptance: this.acceptance,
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
