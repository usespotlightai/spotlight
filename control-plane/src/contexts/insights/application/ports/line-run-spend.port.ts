export const LINE_RUN_SPEND = Symbol('LINE_RUN_SPEND');

export interface LineRunSpend {
  readonly amount: number;
  readonly currency: string;
}

export interface LineRunSpendPort {
  // What the line's task runs that ended in the window cost, a sum a currency.
  between(
    lineId: string,
    from: Date,
    to: Date,
  ): Promise<readonly LineRunSpend[]>;
}
