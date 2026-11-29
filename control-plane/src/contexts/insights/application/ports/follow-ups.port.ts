import type { FollowUpSpan } from '@insights/domain/services/measured-runs';

export const FOLLOW_UPS = Symbol('INSIGHTS_FOLLOW_UPS');

export interface FollowUpsPort {
  countedIn(spans: readonly FollowUpSpan[]): Promise<readonly number[]>;
}
