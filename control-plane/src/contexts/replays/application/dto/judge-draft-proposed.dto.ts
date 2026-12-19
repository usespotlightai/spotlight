import type { Forbidden } from '@shared-kernel/application/dto/resource-outcomes.dto';

export type JudgeDraftProposed =
  | { readonly outcome: 'proposed'; readonly pullRequestId: string }
  | { readonly outcome: 'no-source' }
  | { readonly outcome: 'pull-request-open' }
  | Forbidden;
