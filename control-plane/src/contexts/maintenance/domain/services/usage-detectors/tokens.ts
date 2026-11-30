const tenthsOf = (count: number): string => String(Number(count.toFixed(1)));

export const tokensOf = (count: number): string => {
  if (count >= 1_000_000) {
    return `${tenthsOf(count / 1_000_000)}M`;
  }

  return count >= 1_000
    ? `${tenthsOf(count / 1_000)}k`
    : String(Math.round(count));
};
