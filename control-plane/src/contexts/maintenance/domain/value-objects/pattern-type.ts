export const CORRECTION_PATTERN_TYPES = [
  'codebase',
  'station',
  'process',
] as const;

export type CorrectionPatternType = (typeof CORRECTION_PATTERN_TYPES)[number];

export const PATTERN_TYPES = [...CORRECTION_PATTERN_TYPES, 'memory'] as const;

export type PatternType = (typeof PATTERN_TYPES)[number];

export const isCorrectionPatternType = (
  type: PatternType,
): type is CorrectionPatternType =>
  (CORRECTION_PATTERN_TYPES as readonly PatternType[]).includes(type);
