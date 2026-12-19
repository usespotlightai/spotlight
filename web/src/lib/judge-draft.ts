import type { DraftRunResponseDto, JudgeDraftResponseDto } from '@/lib/api';

// Runs a draft names in full; the rest are counted.
const SHOWN_RUNS = 3;

export const DRAFT_PROPOSE = 'Propose';

export const DRAFT_OPENING = 'Spotlight is opening the pull request.';

const DRAFT_OPEN = 'Its pull request is open.';

const DRAFT_CLOSED = 'Its pull request was closed.';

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

export const DRAFT_NOT_REPLAYED = 'Not replayed.';

const DRAFT_MERGED = 'Its pull request was merged.';

const DRAFT_BLOCKED = 'Spotlight cannot open the pull request yet.';

const DRAFT_FAILED = 'Spotlight could not open the pull request.';

// What the row says of the pull request of the draft's last take: a link once the host has one, and an alert while it is blocked or failed.
export type DraftPullRequestNote = {
  readonly text: string;
  readonly url: string | null;
  readonly alert: boolean;
};

export const draftPullRequestNote = (
  proposed: NonNullable<JudgeDraftResponseDto['proposed']>,
): DraftPullRequestNote => {
  const { url, state, reason } = proposed;

  switch (state) {
    case 'opening':
      return { text: DRAFT_OPENING, url: null, alert: false };
    case 'opened':
    case 'closing':
      return url === null
        ? { text: DRAFT_OPENING, url: null, alert: false }
        : { text: DRAFT_OPEN, url, alert: false };
    case 'blocked':
      return { text: reason ?? DRAFT_BLOCKED, url: null, alert: true };
    case 'failed':
      return { text: reason ?? DRAFT_FAILED, url: null, alert: true };
    case 'merged':
      return { text: DRAFT_MERGED, url, alert: false };
    case 'closed':
      return { text: DRAFT_CLOSED, url, alert: false };
  }
};
