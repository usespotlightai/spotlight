import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';

export interface PatternAbsorption {
  readonly kept: Pattern;
  readonly absorbed: Pattern;
}

const furtherAlong = (a: Pattern, b: Pattern): boolean =>
  a.state === 'surfaced' && b.state === 'watching';

export const patternAbsorptionOf = (
  named: Pattern,
  into: Pattern,
): PatternAbsorption | null => {
  if (
    named.id.equals(into.id) ||
    !named.lineId.equals(into.lineId) ||
    named.source !== 'corrections' ||
    into.source !== 'corrections' ||
    named.concerns !== into.concerns
  ) {
    return null;
  }

  if (!named.absorbable && !into.absorbable) {
    return null;
  }

  const keepsNamed =
    !named.absorbable || (into.absorbable && furtherAlong(named, into));

  return keepsNamed
    ? { kept: named, absorbed: into }
    : { kept: into, absorbed: named };
};
