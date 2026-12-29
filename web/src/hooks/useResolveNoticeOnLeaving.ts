import { useEffect, useRef } from 'react';

import { useResolveInboxNotice } from '@/hooks/api/useResolveInboxNotice';
import type { InboxNotice } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';

const SEEN_AFTER_MS = 3000;

type Visit = {
  noticeId: string | undefined;
  resolvable: boolean;
  settledDuringVisit: boolean;
};

export function useResolveNoticeOnLeaving(
  slug: string | undefined,
  noticeId: string | undefined,
  notice: Pick<InboxNotice, 'resolvable' | 'ongoing' | 'form'> | undefined,
): void {
  const { mutate: resolveNotice } = useResolveInboxNotice();
  // Reading about something that still goes on, or that waits for a reply or
  // a decision, does not settle it.
  const resolvable =
    notice &&
    notice.resolvable &&
    !notice.ongoing &&
    notice.form !== 'asked' &&
    notice.form !== 'name-agent';
  const visit = useRef<Visit>({
    noticeId,
    resolvable: false,
    settledDuringVisit: false,
  });

  useEffect(() => {
    if (visit.current.noticeId !== noticeId) {
      visit.current = {
        noticeId,
        resolvable: false,
        settledDuringVisit: false,
      };
    }
    if (resolvable === false) {
      visit.current.settledDuringVisit = true;
    }
    visit.current.resolvable = resolvable === true;
  }, [noticeId, resolvable]);

  useEffect(() => {
    if (!nonEmpty(slug) || !nonEmpty(noticeId)) {
      return;
    }

    let seen = false;
    let left = false;
    const timer = setTimeout(() => {
      seen = true;
    }, SEEN_AFTER_MS);

    const leave = () => {
      const visited = visit.current;
      if (
        !left &&
        seen &&
        visited.noticeId === noticeId &&
        visited.resolvable &&
        !visited.settledDuringVisit
      ) {
        left = true;
        resolveNotice({ slug, noticeId });
      }
    };

    window.addEventListener('pagehide', leave);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [slug, noticeId, resolveNotice]);
}
