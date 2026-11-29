import { useEffect, useEffectEvent } from 'react';

import { TAB_LINKS_ATTRIBUTE, workspaceLinkAt } from '@/lib/app-tabs';
import { nonEmpty } from '@/lib/non-empty';

const MIDDLE_BUTTON = 1;

const asksForTab = (event: MouseEvent): boolean =>
  event.type === 'auxclick'
    ? event.button === MIDDLE_BUTTON
    : event.metaKey || event.ctrlKey;

const plainClick = (event: MouseEvent): boolean =>
  event.type === 'click' &&
  event.button === 0 &&
  !event.shiftKey &&
  !event.altKey &&
  !event.metaKey &&
  !event.ctrlKey;

const opensInPlace = (target: Element | null): boolean => {
  const holder = target?.closest('a[href], [data-link]');

  return (
    holder instanceof HTMLAnchorElement &&
    (holder.target === '' || holder.target === '_self')
  );
};

const leavesItsArea = (target: Element | null, path: string): boolean => {
  const area = target
    ?.closest(`[${TAB_LINKS_ATTRIBUTE}]`)
    ?.getAttribute(TAB_LINKS_ATTRIBUTE);

  return (
    nonEmpty(area) &&
    path !== area &&
    !path.startsWith(`${area}/`) &&
    !path.startsWith(`${area}?`) &&
    !path.startsWith(`${area}#`)
  );
};

export function useTabLinks(
  slug: string | undefined,
  openAt: (path: string) => void,
): void {
  const linkOf = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    const link = nonEmpty(slug)
      ? workspaceLinkAt(target, window.location.origin, slug)
      : null;

    return link && { target, path: link.path };
  };

  const clicked = useEffectEvent((event: MouseEvent) => {
    const link = event.defaultPrevented ? null : linkOf(event);

    if (link && asksForTab(event)) {
      event.preventDefault();
      openAt(link.path);
    }
  });

  const leaving = useEffectEvent((event: MouseEvent) => {
    const link = plainClick(event) ? linkOf(event) : null;

    if (
      link &&
      opensInPlace(link.target) &&
      leavesItsArea(link.target, link.path)
    ) {
      event.preventDefault();
      openAt(link.path);
    }
  });

  useEffect(() => {
    document.addEventListener('click', leaving, { capture: true });
    document.addEventListener('click', clicked);
    document.addEventListener('auxclick', clicked);

    return () => {
      document.removeEventListener('click', leaving, { capture: true });
      document.removeEventListener('click', clicked);
      document.removeEventListener('auxclick', clicked);
    };
  }, []);
}
