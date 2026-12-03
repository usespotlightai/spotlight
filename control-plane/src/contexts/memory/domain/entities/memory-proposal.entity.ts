import type { Memory } from '@memory/domain/aggregates/memory.aggregate';
import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { MemoryAlreadyDecidedError } from '@memory/domain/exceptions/memory-already-decided.error';
import {
  MEMORY_PROPOSAL_LIFECYCLE,
  type MemoryProposalState,
} from '@memory/domain/lifecycles/memory-proposal.lifecycle';
import { inactiveOf } from '@memory/domain/services/memory-lapse';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import type { MemoryCitation } from '@memory/domain/value-objects/memory-citation';
import type { MemoryDecision } from '@memory/domain/value-objects/memory-decision.vo';
import type { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import type { MemoryKind } from '@memory/domain/value-objects/memory-kind';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import type { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { MemorySource } from '@memory/domain/value-objects/memory-source';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const KIND_CITED: Readonly<Record<MemoryCitation['from'], MemoryKind>> = {
  person: 'correction',
  run: 'environment',
};

const citedOf = (
  cites: MemoryCitation,
): { readonly steps: readonly number[]; readonly notes: readonly number[] } => {
  switch (cites.from) {
    case 'person':
      return { steps: [], notes: cites.notes };
    case 'run':
      return { steps: cites.steps, notes: [] };
    default: {
      const unknown: never = cites;

      return unknown;
    }
  }
};

const MAX_REASON = 500;

const reasonOf = (raw: string): string => {
  const reason = raw.trim();

  if (!reason || reason.length > MAX_REASON) {
    throw new InvalidMemoryError(
      `says why to retire a memory in at most ${MAX_REASON} characters`,
    );
  }

  return reason;
};

export type MemoryProposalStage = StateOf<
  MemoryProposalState,
  {
    proposed: object;
    approved: { decision: MemoryDecision };
    rejected: { decision: MemoryDecision };
    lapsed: { decision: MemoryDecision };
  }
>;

export interface Retiring {
  readonly memory: MemoryId;
  readonly reason: string;
}

export class MemoryProposal {
  private constructor(
    readonly id: MemoryId,
    readonly kind: MemoryKind,
    readonly body: MemoryBody,
    readonly scope: MemoryScope,
    readonly provenance: MemoryProvenance,
    readonly source: MemorySource,
    readonly supersedes: MemoryId | null,
    readonly retires: Retiring | null,
    readonly recordedAt: Date,
    readonly stage: MemoryProposalStage,
  ) {}

  static of(input: {
    id: MemoryId;
    kind: MemoryKind;
    body: MemoryBody;
    scope: MemoryScope;
    provenance: MemoryProvenance;
    source: MemorySource;
    supersedes: MemoryId | null;
    recordedAt: Date;
  }): MemoryProposal {
    if (input.supersedes?.equals(input.id)) {
      throw new InvalidMemoryError('cannot supersede itself');
    }

    return new MemoryProposal(
      input.id,
      input.kind,
      input.body,
      input.scope,
      input.provenance,
      input.source,
      input.supersedes,
      null,
      input.recordedAt,
      { kind: 'proposed' },
    );
  }

  static citing(input: {
    id: MemoryId;
    body: MemoryBody;
    scope: MemoryScope;
    taskId: TaskId;
    runId: RunId;
    cites: MemoryCitation;
    recordedAt: Date;
  }): MemoryProposal {
    const { cites } = input;

    return MemoryProposal.of({
      id: input.id,
      kind: KIND_CITED[cites.from],
      body: input.body,
      scope: input.scope,
      provenance: MemoryProvenance.of({
        taskId: input.taskId,
        runId: input.runId,
        ...citedOf(cites),
      }),
      source: cites.from,
      supersedes: null,
      recordedAt: input.recordedAt,
    });
  }

  static retiring(input: {
    id: MemoryId;
    retired: {
      readonly id: MemoryId;
      readonly kind: MemoryKind;
      readonly body: MemoryBody;
      readonly scope: MemoryScope;
    };
    reason: string;
    provenance: MemoryProvenance;
    source: MemorySource;
    recordedAt: Date;
  }): MemoryProposal {
    if (input.retired.id.equals(input.id)) {
      throw new InvalidMemoryError('cannot retire itself');
    }

    return new MemoryProposal(
      input.id,
      input.retired.kind,
      input.retired.body,
      input.retired.scope,
      input.provenance,
      input.source,
      null,
      { memory: input.retired.id, reason: reasonOf(input.reason) },
      input.recordedAt,
      { kind: 'proposed' },
    );
  }

  static rehydrate(input: {
    id: MemoryId;
    kind: MemoryKind;
    body: MemoryBody;
    scope: MemoryScope;
    provenance: MemoryProvenance;
    source: MemorySource;
    supersedes: MemoryId | null;
    retires: Retiring | null;
    recordedAt: Date;
    stage: MemoryProposalStage;
  }): MemoryProposal {
    if (input.stage.kind === 'lapsed' && !input.retires) {
      throw new InconsistentStateError(
        'memory proposal',
        'lapsed without retiring a memory',
      );
    }

    if (input.retires && input.supersedes) {
      throw new InconsistentStateError(
        'memory proposal',
        'both retires a memory and supersedes one',
      );
    }

    return new MemoryProposal(
      input.id,
      input.kind,
      input.body,
      input.scope,
      input.provenance,
      input.source,
      input.supersedes,
      input.retires,
      input.recordedAt,
      input.stage,
    );
  }

  get state(): MemoryProposalState {
    return this.stage.kind;
  }

  get decision(): MemoryDecision | null {
    return this.stage.kind === 'proposed' ? null : this.stage.decision;
  }

  get proposed(): boolean {
    return this.stage.kind === 'proposed';
  }

  get editable(): boolean {
    return this.proposed && !this.retires;
  }

  inactiveIn(current: readonly Memory[]): readonly string[] {
    return this.retires
      ? inactiveOf([this.retires.memory], current, this.scope.teamId)
      : [];
  }

  get comparable(): boolean {
    return this.proposed && !this.retires;
  }

  get fromOutside(): boolean {
    return this.source === 'outside';
  }

  proposedIn(runId: RunId): boolean {
    return this.proposed && this.provenance.runId.equals(runId);
  }

  matches(other: MemoryProposal): boolean {
    if (this.retires || other.retires) {
      return Boolean(
        this.retires &&
        other.retires &&
        this.retires.memory.equals(other.retires.memory),
      );
    }

    return this.kind === other.kind && this.body.equals(other.body);
  }

  approve(decision: MemoryDecision, body?: string): MemoryProposal {
    if (this.retires && body !== undefined && body !== this.body.value) {
      throw new InvalidMemoryError(
        'is approved as it stands when it retires a memory',
      );
    }

    return this.decided(
      'approve',
      decision,
      body === undefined ? this.body : MemoryBody.of(body),
    );
  }

  reject(decision: MemoryDecision): MemoryProposal {
    return this.decided('reject', decision, this.body);
  }

  lapse(): MemoryProposal {
    const onlyApprovedRetirementsLapse = (): InconsistentStateError =>
      new InconsistentStateError(
        'memory proposal',
        'lapses only an approved retirement',
      );
    const { stage } = this;

    if (stage.kind !== 'approved' || !this.retires) {
      throw onlyApprovedRetirementsLapse();
    }

    return new MemoryProposal(
      this.id,
      this.kind,
      this.body,
      this.scope,
      this.provenance,
      this.source,
      this.supersedes,
      this.retires,
      this.recordedAt,
      {
        kind: MEMORY_PROPOSAL_LIFECYCLE.next('lapse', stage.kind),
        decision: stage.decision,
      },
    );
  }

  restore(): MemoryProposal {
    const proposed = MEMORY_PROPOSAL_LIFECYCLE.next(
      'restore',
      this.state,
      () => this.alreadyDecided,
    );

    return new MemoryProposal(
      this.id,
      this.kind,
      this.body,
      this.scope,
      this.provenance,
      this.source,
      this.supersedes,
      this.retires,
      this.recordedAt,
      { kind: proposed },
    );
  }

  private get alreadyDecided(): MemoryAlreadyDecidedError {
    return new MemoryAlreadyDecidedError(this.id.value, this.state);
  }

  private decided(
    event: 'approve' | 'reject',
    decision: MemoryDecision,
    body: MemoryBody,
  ): MemoryProposal {
    const kind = MEMORY_PROPOSAL_LIFECYCLE.next(
      event,
      this.state,
      () => this.alreadyDecided,
    );

    return new MemoryProposal(
      this.id,
      this.kind,
      body,
      this.scope,
      this.provenance,
      this.source,
      this.supersedes,
      this.retires,
      this.recordedAt,
      { kind, decision },
    );
  }
}
