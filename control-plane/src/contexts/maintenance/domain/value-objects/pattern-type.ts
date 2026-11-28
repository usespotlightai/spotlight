export const PATTERN_TYPES = ['codebase', 'station', 'process'] as const;

export type PatternType = (typeof PATTERN_TYPES)[number];
