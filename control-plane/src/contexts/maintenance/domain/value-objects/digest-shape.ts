export const DIGEST_PART_SHAPES = {
  failures: 5,
  setup: 6,
  loops: 7,
  earlyReads: 8,
} as const;

export const DIGEST_SHAPE = DIGEST_PART_SHAPES.earlyReads;
