// A line that leaves its monthly search ceiling out gets a share of what its task runs cost over the last days, within a least and a most amount.
export const SIZED_SEARCH_MONTH = {
  share: 0.2,
  least: 150,
  most: 1_000,
  overDays: 30,
} as const;
