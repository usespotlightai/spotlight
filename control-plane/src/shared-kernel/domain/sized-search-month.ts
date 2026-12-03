// A line that leaves its monthly search ceiling out gets a share of what its task runs cost over the last days, within a least and a most amount.
export const SIZED_SEARCH_MONTH = {
  share: 0.2,
  least: 150,
  most: 1_000,
  overDays: 30,
} as const;

// A line that leaves its monthly canary ceiling out may spend as much as this many searches at its search ceiling on canary proposals and canaries.
const CANARY_MONTH_SEARCHES = 4;

export const canaryMonthlyCeilingOf = (searchCeiling: number): number =>
  CANARY_MONTH_SEARCHES * searchCeiling;
