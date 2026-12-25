import {
  isToolOutput,
  type ToolOutput,
} from '@integrations/application/ports/integration-runtime.port';
import { celJson, celJsonText } from '@platform/expressions/cel-json';
import type { CelVariables } from '@platform/expressions/cel-variables';
import type { Expression } from '@platform/expressions/expression-engine.port';
import {
  ExpressionError,
  ExpressionFailedError,
  firstLine,
} from '@platform/expressions/expression.errors';
import {
  evaluateText,
  required,
  requiredText,
} from '@platform/expressions/readings';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

export interface Templated {
  readonly parts: readonly (string | Expression)[];
}

export type Structured =
  | { readonly kind: 'value'; readonly value: number | boolean | null }
  | { readonly kind: 'templated'; readonly templated: Templated }
  | { readonly kind: 'list'; readonly items: readonly Structured[] }
  | {
      readonly kind: 'map';
      readonly entries: readonly {
        readonly key: string;
        readonly value: Structured;
      }[];
    };

const OPENED = '${{';
const CLOSED = '}}';

export interface Piece {
  readonly at: number;
  readonly written: string;
}

/** The expressions written into a text, each from its ${{ to the next }}. */
export const piecesIn = (raw: string): Piece[] => {
  const pieces: Piece[] = [];
  let at = raw.indexOf(OPENED);

  while (at !== -1) {
    const closed = raw.indexOf(CLOSED, at + OPENED.length);

    if (closed === -1) {
      break;
    }

    const end = closed + CLOSED.length;
    pieces.push({ at, written: raw.slice(at, end) });
    at = raw.indexOf(OPENED, end);
  }

  return pieces;
};

const lone = (template: Templated): Expression | null => {
  const [only] = template.parts;

  return template.parts.length === 1 && typeof only !== 'string' ? only : null;
};

const joined = (
  template: Templated,
  read: (expression: Expression) => string | null,
): string =>
  template.parts
    .map((each) => (typeof each === 'string' ? each : (read(each) ?? '')))
    .join('');

export const requiredTextOf = (
  template: Templated,
  against: CelVariables,
): string | null => {
  const only = lone(template);

  return only
    ? requiredText(only, against)
    : joined(template, (each) => requiredText(each, against));
};

export const textOf = (
  template: Templated,
  against: CelVariables,
): string | null => {
  const only = lone(template);

  return only
    ? evaluateText(only, against)
    : joined(template, (each) => evaluateText(each, against));
};

const jsonOf = (expression: Expression, read: unknown): unknown => {
  try {
    return celJson(read);
  } catch (error) {
    if (error instanceof ExpressionError) {
      throw new ExpressionFailedError(
        expression.location,
        expression.source,
        firstLine(error, 'cannot be written as JSON'),
      );
    }

    throw error;
  }
};

export const requiredValueOf = (
  structured: Structured,
  against: CelVariables,
): unknown => {
  switch (structured.kind) {
    case 'value':
      return structured.value;
    case 'templated': {
      const only = lone(structured.templated);

      return only
        ? jsonOf(only, required(only, against))
        : requiredTextOf(structured.templated, against);
    }
    case 'list':
      return structured.items.map((each) => requiredValueOf(each, against));
    case 'map':
      return Object.fromEntries(
        structured.entries.map((each) => [
          each.key,
          requiredValueOf(each.value, against),
        ]),
      );
  }
};

export const asJson = (value: unknown): string => celJsonText(value);

export interface RequestBody {
  readonly text: string;
  readonly json: boolean;
}

export const requiredBodyOf = (
  structured: Structured,
  against: CelVariables,
): RequestBody | null => {
  const only =
    structured.kind === 'templated' ? lone(structured.templated) : null;
  const read = only
    ? required(only, against)
    : requiredValueOf(structured, against);

  if (read === null || read === undefined) {
    return null;
  }

  return typeof read === 'string'
    ? { text: read, json: false }
    : { text: asJson(only ? jsonOf(only, read) : read), json: true };
};

export const plainJson = (output: unknown): ToolOutput => {
  const parsed: unknown = JSON.parse(asJson(output ?? null));

  if (!isToolOutput(parsed)) {
    throw new InconsistentStateError('tool output', 'is not plain JSON');
  }

  return parsed;
};
