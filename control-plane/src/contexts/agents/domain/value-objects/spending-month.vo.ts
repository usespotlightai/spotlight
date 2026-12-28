import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

const LENGTH = 'yyyy-mm'.length;

/** A calendar month in UTC, as in 2027-01. */
export class SpendingMonth {
  private readonly kind = 'spending-month';

  private constructor(readonly value: string) {}

  static at(moment: Date): SpendingMonth {
    return new SpendingMonth(moment.toISOString().slice(0, LENGTH));
  }

  static rehydrate(value: string): SpendingMonth {
    if (!/^\d{4}-\d{2}$/.test(value)) {
      throw new InconsistentStateError('spending month', `is ${value}`);
    }

    return new SpendingMonth(value);
  }

  get endsAt(): Date {
    const start = new Date(`${this.value}-01T00:00:00.000Z`);

    return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1));
  }

  equals(other: SpendingMonth): boolean {
    return other instanceof SpendingMonth && this.value === other.value;
  }
}
