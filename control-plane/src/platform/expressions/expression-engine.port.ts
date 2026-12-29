import type { CelVariables } from '@platform/expressions/cel-variables';
import type { Scope } from '@platform/expressions/scope';

export const EXPRESSION_ENGINE = Symbol('EXPRESSION_ENGINE');

export interface Expression {
  readonly source: string;
  readonly location: string | null;
  evaluate(against: CelVariables): unknown;
}

export interface CompileOptions {
  readonly location?: string;
}

export interface ExpressionSpan {
  readonly start: number;
  readonly end: number;
}

export type ExpressionCheck =
  | { readonly valid: true; readonly type: string }
  | {
      readonly valid: false;
      readonly reason: string;
      readonly span: ExpressionSpan | null;
      readonly suggestion: string | null;
    };

/** A condition taken apart at its && and ||: all of its parts have to hold, or any of them. */
export type ConditionParts =
  | {
      readonly kind: 'all' | 'any';
      readonly parts: readonly ConditionParts[];
    }
  | { readonly kind: 'one'; readonly expression: Expression }
  | { readonly kind: 'unknown' };

export interface ExpressionEnginePort {
  check(source: string, scope: Scope): ExpressionCheck;

  compile(source: string, options?: CompileOptions): Expression;

  partsOf(source: string): ConditionParts;
}
