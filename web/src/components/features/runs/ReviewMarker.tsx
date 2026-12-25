import { Inbox } from 'lucide-react';

import { TrailLink } from '@/components/shell/layout/TrailLink';
import { t } from '@/lib/i18n';
import { inboxItemPath } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import type { Review } from '@/lib/run';
import { since } from '@/lib/since';
import { cn } from '@/lib/utils';

const SHOWN: Record<Review['state'], string> = {
  pending: t('runs.reviewMarker.waitingForYou'),
  answered: t('runs.reviewMarker.answered'),
  'moved-on': t('runs.reviewMarker.movedOnWithoutAnAnswer'),
};

type ReviewMarkerProps = {
  slug: string | undefined;
  review: Review;
  runId: string;
  at: string;
};

export function ReviewMarker({ slug, review, runId, at }: ReviewMarkerProps) {
  return (
    <li>
      <TrailLink
        to={
          nonEmpty(slug)
            ? inboxItemPath(slug, review.conversationId, runId)
            : ''
        }
        className={cn(
          'flex h-9 min-w-0 items-center gap-2 rounded-md px-2 text-sm outline-none transition-colors hover:bg-accent',
          review.state === 'pending'
            ? 'text-muted-foreground'
            : 'text-faint opacity-70',
        )}
      >
        <Inbox className="size-4 shrink-0" aria-hidden />

        <span className="truncate">{SHOWN[review.state]}</span>

        <span className="ml-auto shrink-0 text-xs tabular-nums">
          {since(at)}
        </span>
      </TrailLink>
    </li>
  );
}
