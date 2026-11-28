import {
  type MeteredField,
  MeteredUsage,
} from '@integrations/domain/value-objects/metered-usage.vo';
import type { UsageIR } from '@integrations/infrastructure/integrations/integration.compile';
import {
  type Templated,
  textOf,
} from '@integrations/infrastructure/integrations/templating';
import type { CelVariables } from '@platform/expressions/cel-variables';
import type { Expression } from '@platform/expressions/expression-engine.port';
import { value } from '@platform/expressions/readings';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const UNREAD = Symbol('unread');

type Read<T> = T | null | typeof UNREAD;

const numberOf = (
  expression: Expression | null,
  against: CelVariables,
): Read<number> => {
  if (!expression) {
    return null;
  }

  const read = value(expression, against);

  if (typeof read === 'bigint') {
    return Number(read);
  }

  return typeof read === 'number' ? read : UNREAD;
};

const textIn = (
  templated: Templated | null,
  against: CelVariables,
): Read<string> => {
  if (!templated) {
    return null;
  }

  const read = textOf(templated, against);

  return nonEmpty(read) ? read : UNREAD;
};

export const meteredFrom = (
  usage: UsageIR,
  against: CelVariables,
): MeteredUsage => {
  const unread: MeteredField[] = [];
  const known = <T>(read: Read<T>, field: MeteredField): T | null => {
    if (read === UNREAD) {
      unread.push(field);
      return null;
    }

    return read;
  };

  return MeteredUsage.reported({
    model: known(textIn(usage.model, against), 'model'),
    inputTokens: known(numberOf(usage.inputTokens, against), 'input_tokens'),
    outputTokens: known(numberOf(usage.outputTokens, against), 'output_tokens'),
    cost: known(numberOf(usage.cost, against), 'cost'),
    currency: known(textIn(usage.currency, against), 'currency'),
    unread,
  });
};
