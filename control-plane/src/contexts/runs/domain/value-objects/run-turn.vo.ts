import type { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export const RUN_TURN_STATES = ['pending', 'kept'] as const;

export type RunTurnState = (typeof RUN_TURN_STATES)[number];

export type PendingTurn = RunTurn<'pending'>;

export type KeptTurn = RunTurn<'kept'>;

export class RunTurn<S extends RunTurnState = RunTurnState> {
  private constructor(
    readonly state: S,
    readonly report: HandoverReport,
    readonly reportedBy: RunnerId,
    readonly suspendedAt: Date,
  ) {}

  static pending(
    report: HandoverReport,
    reportedBy: RunnerId,
    suspendedAt: Date,
  ): PendingTurn {
    return new RunTurn('pending', report, reportedBy, suspendedAt);
  }

  static rehydrate(input: {
    state: RunTurnState;
    report: HandoverReport;
    reportedBy: RunnerId;
    suspendedAt: Date;
  }): PendingTurn | KeptTurn {
    const { report, reportedBy, suspendedAt } = input;

    return input.state === 'pending'
      ? new RunTurn('pending', report, reportedBy, suspendedAt)
      : new RunTurn('kept', report, reportedBy, suspendedAt);
  }

  get pending(): boolean {
    return this.state === 'pending';
  }

  kept(): KeptTurn {
    return new RunTurn('kept', this.report, this.reportedBy, this.suspendedAt);
  }
}
