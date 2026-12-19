import type { DraftRunResponseDto, JudgeDraftResponseDto } from '@/lib/api';

// Runs a draft names in full; the rest are counted.
const SHOWN_RUNS = 3;

export const DRAFT_PROPOSE = 'Propose';

export const DRAFT_OPENING = 'Spotlight is opening the pull request.';

export const DRAFT_OPEN = 'Its pull request is open.';

export const DRAFT_CLOSED = 'Its pull request was closed.';

export const SENT_BACK_PASSED = 'Sent back, judge passed:';

export const ACCEPTED_FAILED = 'Accepted, judge failed:';

export const DRAFT_PATTERN = 'Pattern:';

export const shownRuns = (
  runs: readonly DraftRunResponseDto[],
): { shown: readonly DraftRunResponseDto[]; more: number } => ({
  shown: runs.slice(0, SHOWN_RUNS),
  more: Math.max(0, runs.length - SHOWN_RUNS),
});

// Whether the row offers to propose the draft, or says what became of its pull request.
export const offersDraft = (draft: JudgeDraftResponseDto | null): boolean =>
  draft !== null && (draft.proposable || draft.proposed !== null);

// What became of the pull request a person opened from the draft.
export const draftPullRequestState = (
  proposed: NonNullable<JudgeDraftResponseDto['proposed']>,
): 'failed' | 'closed' | 'open' | 'opening' =>
  proposed.failed !== null
    ? 'failed'
    : !proposed.open
      ? 'closed'
      : proposed.url !== null
        ? 'open'
        : 'opening';
