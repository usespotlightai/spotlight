import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import type { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';

export type ChatApprovalCheck =
  | {
      readonly kind: 'approved';
      readonly claimed: MessagePosition;
      readonly edited: ToolInputs | null;
    }
  | { readonly kind: 'pending' }
  | { readonly kind: 'dismissed'; readonly reason: string }
  // Another person approved another call of the same tool. Spotlight makes that one first, with their access.
  | { readonly kind: 'another-first' };
