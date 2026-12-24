import type {
  decisionSet,
  decisionSetMerge,
  decisionSetPullRequest,
} from '@change-review/infrastructure/persistence/drizzle/schemas/decision.schema';

export type DecisionSetRow = typeof decisionSet.$inferSelect;

export type PullRequestRow = typeof decisionSetPullRequest.$inferSelect;

export type MergeRow = typeof decisionSetMerge.$inferSelect;
