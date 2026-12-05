import { InvalidGroupingSpendError } from '@maintenance/domain/exceptions/invalid-grouping-spend.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A team's monthly cap grows with its lines, as each line brings its own corrections to group.
export const GROUPING_CAP_PER_LINE_USD = 5;

export const ESTIMATED_SESSION_USD = GROUPING_CAP_PER_LINE_USD / 20;

export const groupingCapOf = (lines: number): number =>
  GROUPING_CAP_PER_LINE_USD * Math.max(1, lines);

// A task held only by sessions reserved but not yet priced looks again soon, not next month.
const RESERVED_HOLD_MS = 10 * 60 * 1000;

const CAP_CURRENCY = 'USD';

export interface SessionCost {
  readonly amount: number;
  readonly currency: string;
}

export type SessionCharge =
  | { readonly kind: 'reported'; readonly cost: SessionCost | null }
  | { readonly kind: 'estimated' };

export const ESTIMATED: SessionCharge = { kind: 'estimated' };

export const reported = (cost: SessionCost | null): SessionCharge => ({
  kind: 'reported',
  cost,
});

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const monthOf = (at: Date): string => at.toISOString().slice(0, 7);

export const nextMonthStart = (at: Date): Date =>
  new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));

interface SpendFields {
  readonly teamId: TeamId;
  readonly workspaceId: WorkspaceId;
  readonly month: string;
  readonly spentUsd: number;
  readonly sessions: number;
  readonly unpriced: number;
  readonly estimated: number;
  readonly reserved: readonly string[];
  readonly version: number;
}

export class GroupingSpend {
  private constructor(private readonly s: SpendFields) {}

  static none(input: {
    teamId: TeamId;
    workspaceId: WorkspaceId;
    at: Date;
  }): GroupingSpend {
    return new GroupingSpend({
      teamId: input.teamId,
      workspaceId: input.workspaceId,
      month: monthOf(input.at),
      spentUsd: 0,
      sessions: 0,
      unpriced: 0,
      estimated: 0,
      reserved: [],
      version: 0,
    });
  }

  static rehydrate(fields: SpendFields): GroupingSpend {
    if (
      fields.version < 0 ||
      fields.spentUsd < 0 ||
      fields.sessions < 0 ||
      fields.unpriced < 0 ||
      fields.estimated < 0 ||
      fields.unpriced + fields.estimated > fields.sessions ||
      new Set(fields.reserved).size !== fields.reserved.length ||
      !MONTH.test(fields.month)
    ) {
      throw new InconsistentStateError(
        'grouping spend',
        'has a negative count, a session reserved twice or no month',
      );
    }

    return new GroupingSpend(fields);
  }

  get teamId(): TeamId {
    return this.s.teamId;
  }

  get workspaceId(): WorkspaceId {
    return this.s.workspaceId;
  }

  get month(): string {
    return this.s.month;
  }

  get spentUsd(): number {
    return this.s.spentUsd;
  }

  get sessions(): number {
    return this.s.sessions;
  }

  get unpriced(): number {
    return this.s.unpriced;
  }

  get estimated(): number {
    return this.s.estimated;
  }

  get reserved(): readonly string[] {
    return this.s.reserved;
  }

  get version(): number {
    return this.s.version;
  }

  get reservedUsd(): number {
    return this.s.reserved.length * ESTIMATED_SESSION_USD;
  }

  allows(capUsd: number): boolean {
    return this.s.spentUsd + this.reservedUsd < capUsd;
  }

  spent(capUsd: number): boolean {
    return this.s.spentUsd >= capUsd;
  }

  // When a task this spend refused may try again: next month once the cap is spent, else once reserved sessions may have settled.
  heldUntil(capUsd: number, now: Date): Date {
    return this.spent(capUsd)
      ? nextMonthStart(now)
      : new Date(now.getTime() + RESERVED_HOLD_MS);
  }

  holds(session: string): boolean {
    return this.s.reserved.includes(session);
  }

  reserve(session: string, capUsd: number): GroupingSpend {
    if (this.holds(session)) {
      return this;
    }

    if (!this.allows(capUsd)) {
      throw new InvalidGroupingSpendError(
        'reserves a session only while spent and reserved stay under the monthly cap',
      );
    }

    return new GroupingSpend({
      ...this.s,
      reserved: [...this.s.reserved, session],
    });
  }

  settled(session: string, charge: SessionCharge): GroupingSpend {
    if (!this.holds(session)) {
      throw new InvalidGroupingSpendError('settles only a session it reserved');
    }

    const released = new GroupingSpend({
      ...this.s,
      reserved: this.s.reserved.filter((each) => each !== session),
      sessions: this.s.sessions + 1,
    });

    return charge.kind === 'reported'
      ? released.charged(charge.cost)
      : released.atEstimate();
  }

  private charged(cost: SessionCost | null): GroupingSpend {
    if (cost && (!Number.isFinite(cost.amount) || cost.amount < 0)) {
      throw new InvalidGroupingSpendError('counts only a cost of zero or more');
    }

    if (!cost || cost.currency.toUpperCase() !== CAP_CURRENCY) {
      return new GroupingSpend({
        ...this.s,
        spentUsd: this.s.spentUsd + ESTIMATED_SESSION_USD,
        unpriced: this.s.unpriced + 1,
      });
    }

    return new GroupingSpend({
      ...this.s,
      spentUsd: this.s.spentUsd + cost.amount,
    });
  }

  private atEstimate(): GroupingSpend {
    return new GroupingSpend({
      ...this.s,
      spentUsd: this.s.spentUsd + ESTIMATED_SESSION_USD,
      estimated: this.s.estimated + 1,
    });
  }
}
