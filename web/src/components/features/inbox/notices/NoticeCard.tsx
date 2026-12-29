import { NameAgentActions } from '@/components/features/inbox/notices/NameAgentActions';
import { NoticeWords } from '@/components/features/inbox/notices/NoticeWords';
import { PatternReview } from '@/components/features/maintenance/PatternReview';
import { ButtonLink } from '@/components/ui/button-link';
import {
  type InboxNotice,
  NOTICE_POINTS_LABEL,
  noticeLinkPath,
  openedAt,
} from '@/lib/inbox';
import { patternIdOfLink } from '@/lib/maintenance';

type NoticeCardProps = {
  slug: string;
  notice: InboxNotice;
};

// Their points are what somebody wrote, not a list of facts.
const SAID_IN_WORDS: ReadonlySet<InboxNotice['form']> = new Set([
  'asked',
  'name-agent',
]);

export function NoticeCard({ slug, notice }: NoticeCardProps) {
  const patternId =
    notice.form === 'pattern' ? patternIdOfLink(notice.link) : null;
  const review =
    patternId !== null && notice.teamId !== null
      ? { patternId, teamId: notice.teamId }
      : null;
  const noticeDetails = (
    <>
      {SAID_IN_WORDS.has(notice.form) ? (
        <NoticeWords words={notice.points} label={notice.headline} />
      ) : (
        <NoticePoints points={notice.points} />
      )}
      {notice.form === 'name-agent' ? (
        <NameAgentActions slug={slug} notice={notice} />
      ) : (
        <NoticeLinks slug={slug} notice={notice} />
      )}
    </>
  );

  return (
    <article
      data-slot="notice"
      aria-labelledby="notice-headline"
      className="flex flex-col gap-5"
    >
      <header className="flex flex-col gap-3">
        <p className="text-center text-muted-foreground text-xs">
          <time dateTime={notice.askedAt}>{openedAt(notice.askedAt)}</time>
        </p>
        <h1
          id="notice-headline"
          className="font-medium text-base text-foreground"
        >
          {notice.headline}
        </h1>
      </header>

      {review === null ? (
        noticeDetails
      ) : (
        <PatternReview
          slug={slug}
          teamId={review.teamId}
          patternId={review.patternId}
          fallback={noticeDetails}
        />
      )}
    </article>
  );
}

function NoticePoints({ points }: { points: readonly string[] }) {
  if (points.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="notice-points" className="flex flex-col gap-2">
      <h2
        id="notice-points"
        className="font-medium text-muted-foreground text-xs"
      >
        {NOTICE_POINTS_LABEL}
      </h2>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-foreground text-sm leading-6">
        {points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
    </section>
  );
}

function NoticeLinks({ slug, notice }: NoticeCardProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {notice.externalLink && (
        <ButtonLink variant="default" href={notice.externalLink.url}>
          {notice.externalLink.label}
        </ButtonLink>
      )}
      <ButtonLink
        variant={notice.externalLink ? 'outline' : 'default'}
        to={noticeLinkPath(slug, notice)}
      >
        {notice.linkLabel}
      </ButtonLink>
    </div>
  );
}
