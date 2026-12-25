import type { SelectedLineRange, SelectionSide } from '@pierre/diffs';

import type {
  CodeReviewResponseDto,
  ReviewCommentResponseDto,
  ReviewResponseDto,
} from '@/lib/api';
import type { DiffFile, DiffHunk } from '@/lib/change-stack';
import { t } from '@/lib/i18n';

export type CodeReview = CodeReviewResponseDto;

export type ReviewComment = ReviewCommentResponseDto;

type SubmittedReview = ReviewResponseDto;

export type ReviewSide = NonNullable<ReviewComment['side']>;

export type ReviewVerdict = SubmittedReview['verdict'];

export interface ReviewSpot {
  readonly path: string;
  readonly side: ReviewSide;
  readonly line: number;
  readonly startLine: number | null;
}

type LineComment = ReviewComment & {
  readonly side: ReviewSide;
  readonly line: number;
};

export interface ReviewThread {
  readonly root: LineComment;
  readonly replies: readonly ReviewComment[];
}

export const VERDICTS: readonly {
  readonly id: ReviewVerdict;
  readonly label: string;
  readonly description: string;
}[] = [
  {
    id: 'comment',
    label: t('changes.review.verdict.comment'),
    description: t('changes.review.verdictDescription.comment'),
  },
  {
    id: 'approve',
    label: t('changes.review.verdict.approve'),
    description: t('changes.review.verdictDescription.approve'),
  },
  {
    id: 'request-changes',
    label: t('changes.review.verdict.requestChanges'),
    description: t('changes.review.verdictDescription.requestChanges'),
  },
];

const onLines = (comment: ReviewComment): comment is LineComment =>
  comment.line !== null;

export const threadsOf = (comments: readonly ReviewComment[]): ReviewThread[] =>
  comments
    .filter((comment) => comment.replyTo === null)
    .filter(onLines)
    .map((root) => ({
      root,
      replies: comments.filter((comment) => comment.replyTo === root.id),
    }));

const sameRepository = (one: string, other: string) =>
  one.toLowerCase() === other.toLowerCase();

const shownInStack = (
  comment: ReviewComment,
  repository: string | null,
  alone: boolean,
): boolean =>
  comment.repository === null
    ? alone || repository === null
    : repository !== null && sameRepository(comment.repository, repository);

export const reviewOfStack = (
  review: CodeReview | undefined,
  repository: string | null,
  alone: boolean,
): CodeReview | undefined =>
  review && {
    ...review,
    comments: review.comments.filter((comment) =>
      shownInStack(comment, repository, alone),
    ),
  };

export const fileCommentsOf = (
  comments: readonly ReviewComment[],
  path: string,
): ReviewComment[] => {
  const roots = new Set(
    comments
      .filter(
        (comment) =>
          comment.replyTo === null &&
          comment.path === path &&
          comment.line === null,
      )
      .map((comment) => comment.id),
  );

  return comments.filter(
    (comment) =>
      roots.has(comment.id) ||
      (comment.replyTo !== null && roots.has(comment.replyTo)),
  );
};

export const sideOf = (selection: SelectionSide | undefined): ReviewSide =>
  selection === 'deletions' ? 'old' : 'new';

export const selectionSideOf = (side: ReviewSide): SelectionSide =>
  side === 'old' ? 'deletions' : 'additions';

export const within = (
  hunk: DiffHunk,
  side: ReviewSide,
  line: number,
): boolean => {
  const start = side === 'old' ? hunk.oldStart : hunk.newStart;
  const count = side === 'old' ? hunk.oldLines : hunk.newLines;

  return line >= start && line < start + Math.max(count, 1);
};

export const threadsIn = (
  threads: readonly ReviewThread[],
  file: DiffFile,
  hunk: DiffHunk,
): ReviewThread[] =>
  threads.filter(
    ({ root }) => root.path === file.path && within(hunk, root.side, root.line),
  );

export const rangeOf = (spot: ReviewSpot): SelectedLineRange => ({
  start: spot.startLine ?? spot.line,
  end: spot.line,
  side: selectionSideOf(spot.side),
});

export const spotOf = (path: string, range: SelectedLineRange): ReviewSpot => {
  const endSide = range.endSide ?? range.side;

  if (range.side !== endSide) {
    return { path, side: sideOf(endSide), line: range.end, startLine: null };
  }

  const first = Math.min(range.start, range.end);
  const last = Math.max(range.start, range.end);

  return {
    path,
    side: sideOf(endSide),
    line: last,
    startLine: first === last ? null : first,
  };
};

export const linesOf = (spot: ReviewSpot): string =>
  spot.startLine === null
    ? t('changes.review.line', { line: spot.line })
    : t('changes.review.lines', {
        startLine: spot.startLine,
        line: spot.line,
      });

export const samePlace = (
  spot: ReviewSpot | null,
  other: ReviewSpot,
): boolean =>
  spot !== null &&
  spot.path === other.path &&
  spot.side === other.side &&
  spot.line === other.line;

export type PullRequestRoute = CodeReview['landings'][number]['route'];

export const routeOf = (
  review: CodeReview | undefined,
  repository: string | null,
): PullRequestRoute =>
  review?.landings.find((landing) =>
    landing.repository === null || repository === null
      ? landing.repository === repository
      : sameRepository(landing.repository, repository),
  )?.route ?? 'waiting';

export const drafts = (review: CodeReview | undefined): number =>
  review?.comments.filter((comment) => comment.state === 'draft').length ?? 0;

export const whoWrote = (comment: ReviewComment): string =>
  comment.viewerIsAuthor ? t('changes.review.you') : comment.authorName;
