import {
  MAX_DIFF_MIB,
  MAX_HUNKS,
} from '@change-review/domain/value-objects/diff.vo';
import type { StackFailure } from '@change-review/domain/value-objects/stack-progress.vo';

const TEXT: Readonly<Record<StackFailure, string>> = {
  'not-generated': 'Spotlight couldn’t generate the change stack.',
  'too-large': `The change is too large for one change stack. Limit: ${MAX_HUNKS.toLocaleString('en-US')} hunks and ${MAX_DIFF_MIB} MiB.`,
  'insufficient-credits':
    'The model provider had no credits left. Please add credits at your provider.',
  'no-draft-in-time':
    'The session that drafts this change stack gave no usable draft within a day, so Spotlight stopped waiting.',
  'broke-rules': 'The generated stack did not assign every hunk in order.',
};

export const changeStackFailureText = (
  failure: StackFailure | null,
): string | null => (failure ? TEXT[failure] : null);

/** What anybody may read, so without the state of the workspace's account at its model provider. */
export const publicChangeStackFailureText = (
  failure: StackFailure | null,
): string | null =>
  changeStackFailureText(
    failure === 'insufficient-credits' ? 'not-generated' : failure,
  );
