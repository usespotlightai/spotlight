export const itemAt = <T>(items: readonly T[], index: number): T | undefined =>
  items[index];

export const firstOf = <T>(items: readonly T[]): T | undefined =>
  itemAt(items, 0);

export const lastOf = <T>(items: readonly T[]): T | undefined =>
  items[items.length - 1];
