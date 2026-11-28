import { nonEmpty } from '@shared-kernel/domain/non-empty';
import {
  isCostAmount,
  isCurrency,
  type ModelCall,
  type ModelCost,
} from '@shared-kernel/domain/value-objects/model-usage.vo';

const MAX_MODEL_LENGTH = 200;

export type MeteredField =
  | 'model'
  | 'input_tokens'
  | 'output_tokens'
  | 'cost'
  | 'currency';

const isCount = (value: number): boolean =>
  Number.isSafeInteger(value) && value >= 0;

export class MeteredUsage implements ModelCall {
  private constructor(
    readonly model: string | null,
    readonly inputTokens: number | null,
    readonly outputTokens: number | null,
    readonly cost: ModelCost | null,
    readonly unread: readonly MeteredField[],
  ) {}

  static reported(read: {
    model: string | null;
    inputTokens: number | null;
    outputTokens: number | null;
    cost: number | null;
    currency: string | null;
    unread: readonly MeteredField[];
  }): MeteredUsage {
    const unread = new Set(read.unread);
    const model = read.model?.trim() ?? null;
    const currency = read.currency?.trim().toUpperCase() ?? null;
    const counted = (
      value: number | null,
      field: MeteredField,
    ): number | null => {
      if (value !== null && !isCount(value)) {
        unread.add(field);
        return null;
      }

      return value;
    };
    const inputTokens = counted(read.inputTokens, 'input_tokens');
    const outputTokens = counted(read.outputTokens, 'output_tokens');

    if (model !== null && model.length > MAX_MODEL_LENGTH) {
      unread.add('model');
    }

    if (read.cost !== null && !isCostAmount(read.cost)) {
      unread.add('cost');
    }
    if (read.cost !== null && (currency === null || !isCurrency(currency))) {
      unread.add('currency');
    }

    const cost =
      read.cost !== null &&
      currency !== null &&
      !unread.has('cost') &&
      !unread.has('currency')
        ? { amount: read.cost, currency }
        : null;

    return new MeteredUsage(
      nonEmpty(model) && !unread.has('model') ? model : null,
      inputTokens,
      outputTokens,
      cost,
      [...unread].sort(),
    );
  }
}
