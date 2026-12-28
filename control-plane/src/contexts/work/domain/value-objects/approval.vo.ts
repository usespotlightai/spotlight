import type { StateOf } from '@shared-kernel/domain/lifecycle';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { sameOrBothNone } from '@shared-kernel/domain/same-or-both-none';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { InvalidApprovalAnswerError } from '@work/domain/exceptions/invalid-approval-answer.error';
import {
  APPROVAL_LIFECYCLE,
  type ApprovalStatus,
} from '@work/domain/lifecycles/approval.lifecycle';
import type { ApprovalIntent } from '@work/domain/value-objects/approval-intent.vo';
import type { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import type { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import type { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';

export type ApprovalDecision = Exclude<ApprovalStatus, 'pending'>;

export type ApprovalEdits = Readonly<Record<string, string>>;

export interface Decided {
  readonly by: UserId;
  readonly at: Date;
  readonly reason: string;
}

export type ApprovalStage = StateOf<
  ApprovalStatus,
  {
    pending: object;
    approved: {
      readonly decided: Decided;
      readonly spent: boolean;
      readonly edited: ToolCall | null;
    };
    dismissed: { readonly decided: Decided };
  }
>;

const sameDecision = (a: Decided | null, b: Decided | null): boolean =>
  a === null || b === null
    ? a === b
    : a.by.equals(b.by) &&
      a.at.getTime() === b.at.getTime() &&
      a.reason === b.reason;

export class Approval {
  private constructor(
    readonly subject: ApprovalSubject,
    // Where on its line the task was. Null in a chat.
    readonly at: StationId | null,
    readonly because: string,
    readonly stage: ApprovalStage,
    readonly intent: ApprovalIntent | null,
    readonly askedOf: UserId | null,
  ) {}

  static request(
    subject: ApprovalSubject,
    at: StationId | null,
    needed: ApprovalNeeded,
    intent: ApprovalIntent | null,
  ): Approval {
    return new Approval(
      subject,
      at,
      needed.because,
      { kind: 'pending' },
      intent,
      needed.askedOf,
    );
  }

  static rehydrate(input: {
    subject: ApprovalSubject;
    at: StationId | null;
    because: string;
    stage: ApprovalStage;
    intent: ApprovalIntent | null;
    askedOf: UserId | null;
  }): Approval {
    return new Approval(
      input.subject,
      input.at,
      input.because,
      input.stage,
      input.intent,
      input.askedOf,
    );
  }

  static isPending(status: ApprovalStatus): boolean {
    return status === 'pending';
  }

  get status(): ApprovalStatus {
    return this.stage.kind;
  }

  get decided(): Decided | null {
    return this.stage.kind === 'pending' ? null : this.stage.decided;
  }

  get spent(): boolean {
    return this.stage.kind === 'approved' && this.stage.spent;
  }

  get edited(): ToolCall | null {
    return this.stage.kind === 'approved' ? this.stage.edited : null;
  }

  get open(): boolean {
    return Approval.isPending(this.status);
  }

  get grants(): boolean {
    return this.stage.kind === 'approved' && !this.stage.spent;
  }

  grantedFor(askedOf: UserId | null): boolean {
    return (
      this.grants &&
      (askedOf === null || (this.decided?.by.equals(askedOf) ?? false))
    );
  }

  get dismisses(): boolean {
    return this.status === 'dismissed';
  }

  get goesAheadWith(): ToolInputs | null {
    return this.edited?.inputs ?? null;
  }

  appliesTo(subject: ApprovalSubject, at: StationId | null): boolean {
    return (
      sameOrBothNone(this.at, at) &&
      (this.subject.equals(subject) ||
        (this.edited !== null &&
          ApprovalSubject.toolCall(this.edited).equals(subject)))
    );
  }

  decide(
    decision: ApprovalDecision,
    decided: Decided,
    edits: ApprovalEdits | null = null,
  ): Approval {
    const kind = APPROVAL_LIFECYCLE.next(
      decision === 'approved' ? 'approve' : 'dismiss',
      this.stage.kind,
    );

    if (
      decision === 'approved' &&
      this.askedOf &&
      !this.askedOf.equals(decided.by)
    ) {
      throw new InvalidApprovalAnswerError(
        'Only the person whose account this tool uses can approve the request.',
      );
    }

    if (kind === 'dismissed') {
      if (edits) {
        throw new InvalidApprovalAnswerError(
          'You can’t run a dismissed request with changes.',
        );
      }

      return this.with({ kind, decided });
    }

    return this.with({
      kind,
      decided,
      spent: false,
      edited: edits ? this.changedBy(edits) : null,
    });
  }

  changedBy(edits: ApprovalEdits): ToolCall | null {
    const asked = this.subject.when({
      toolCall: (call) => call,
      harnessPermission: () => {
        throw new InvalidApprovalAnswerError(
          'Choose yes or no for this harness permission. You can’t edit the request.',
        );
      },
    });
    const edited = asked.editedTo(edits);

    if (!('call' in edited)) {
      throw new InvalidApprovalAnswerError(
        nonEmpty(edited.problem)
          ? `The edited request cannot run. Problem: ${edited.problem}`
          : `Edits must fill every input of the call with a value of its kind. Inputs of the call: ${asked.writtenInputs.map((each) => each.name).join(', ') || 'none'}`,
      );
    }

    return edited.call.equals(asked) ? null : edited.call;
  }

  claimed(): Approval {
    const { stage } = this;

    if (stage.kind !== 'approved' || stage.spent) {
      throw new InvalidApprovalAnswerError(
        'Approval didn’t grant the required permissions. The tool can’t run.',
      );
    }

    return this.with({ ...stage, spent: true });
  }

  returned(): Approval {
    const { stage } = this;

    return stage.kind === 'approved' && stage.spent
      ? this.with({ ...stage, spent: false })
      : this;
  }

  private with(stage: ApprovalStage): Approval {
    return new Approval(
      this.subject,
      this.at,
      this.because,
      stage,
      this.intent,
      this.askedOf,
    );
  }

  equals(other: Approval): boolean {
    return (
      this.subject.equals(other.subject) &&
      sameOrBothNone(this.at, other.at) &&
      this.because === other.because &&
      this.status === other.status &&
      sameDecision(this.decided, other.decided) &&
      this.spent === other.spent &&
      sameOrBothNone(this.edited, other.edited) &&
      sameOrBothNone(this.intent, other.intent) &&
      sameOrBothNone(this.askedOf, other.askedOf)
    );
  }
}
