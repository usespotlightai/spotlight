import type { CeilingRaiseDto } from '@replays/application/dto/ceiling-raise.dto';
import type { Forbidden } from '@shared-kernel/application/dto/resource-outcomes.dto';

export type CeilingRaiseProposed =
  | {
      readonly outcome: 'proposed';
      readonly pullRequestId: string;
      readonly raise: CeilingRaiseDto;
    }
  // The ceiling already pays for the start, Spotlight sizes it, or no start is refused under it.
  | { readonly outcome: 'nothing-to-raise' }
  | { readonly outcome: 'no-source' }
  | Forbidden;
