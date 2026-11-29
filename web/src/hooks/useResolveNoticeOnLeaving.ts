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

// Resolves an open notice when the person leaves it after reading it for a few seconds, so the inbox does not move while they read. A notice that the person cannot resolve stays open: for example, a notice that resolves itself when its cause ends. A notice that someone resolved during the visit also stays as it is.
export function useResolveNoticeOnLeaving(
  slug: string | undefined,
  noticeId: string | undefined,
  notice: Pick<InboxNotice, 'resolvable'> | undefined,
): void {
  const { mutate: resolveNotice } = useResolveInboxNotice();
  const resolvable = notice?.resolvable;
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
    const timer = setTimeout(() => {
      seen = true;
    }, SEEN_AFTER_MS);

    return () => {
      clearTimeout(timer);
      const left = visit.current;
      if (
        seen &&
        left.noticeId === noticeId &&
        left.resolvable &&
        !left.settledDuringVisit
      ) {
        resolveNotice({ slug, noticeId });
      }
    };
  }, [slug, noticeId, resolveNotice]);
}
