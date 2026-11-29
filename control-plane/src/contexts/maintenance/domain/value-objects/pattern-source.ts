export const PATTERN_SOURCES = ['corrections', 'usage'] as const;

export type PatternSource = (typeof PATTERN_SOURCES)[number];
