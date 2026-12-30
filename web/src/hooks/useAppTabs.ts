import { useCallback, useEffect, useRef, useState } from 'react';
import { type Location, useLocation, useNavigate } from 'react-router';

import {
  APP_TABS_KEY,
  type AppTabs,
  activeTabOf,
  back,
  closed,
  forward,
  moved,
  newTabPath,
  focused,
  opened,
  openedOn,
  panesOf,
  type Place,
  placeAt,
  placed,
  type SplitSide,
  selected,
  storableTabs,
  storedTabs,
  titled,
  visited,
  withoutPane,
  type AppTab,
  type Panes,
} from '@/lib/app-tabs';
import { desktopApp } from '@/lib/desktop';
import type { ReportTitle, TabTitle } from '@/lib/tab-title';
import type { Team } from '@/lib/team';

const tabStorage = (): Storage =>
  desktopApp()?.extraWindow ? sessionStorage : localStorage;

const readTabs = (storageKey: string, here: Place): AppTabs => {
  let stored: string | null = null;
  try {
    stored = tabStorage().getItem(storageKey);
  } catch {}
  return visited(storedTabs(stored, crypto.randomUUID(), here), here);
};

type Change = (next: (tabs: AppTabs) => AppTabs) => void;

function useTitleReports(change: Change) {
  const reports = useRef(new Map<string, ReportTitle>());

  return useCallback(
    (id: string): ReportTitle => {
      const known = reports.current.get(id);
      if (known) {
        return known;
      }

      let titles: { title: TabTitle }[] = [];
      const report: ReportTitle = (title) => {
        const entry = { title };
        titles = [...titles, entry];
        change((current) => titled(current, title.name, id, title.within));

        return () => {
          titles = titles.filter((each) => each !== entry);
          const top = titles.at(-1);
          if (top) {
            change((current) =>
              titled(current, top.title.name, id, top.title.within),
            );
          }
        };
      };
      reports.current.set(id, report);

      return report;
    },
    [change],
  );
}

const placeOf = (
  pathname: string,
  search: string,
  hash: string,
  state: unknown,
): Place => placeAt(`${pathname}${search}${hash}`, state);

type AppTabsResult = {
  tabs: readonly AppTab[];
  activeId: string;
  splitId: string | null;
  panes: Panes;
  titleFor: (id: string) => ReportTitle;
  visit: (id: string, place: Place) => void;
  focus: (id: string) => void;
  select: (id: string) => void;
  close: (id: string) => void;
  canPlace: (id: string, side: SplitSide) => boolean;
  place: (id: string, side: SplitSide) => void;
  hidePane: (side: SplitSide) => void;
  move: (id: string, to: string) => void;
  canGoBack: boolean;
  canGoForward: boolean;
  back: () => void;
  forward: () => void;
  open: () => void;
  openAt: (path: string, side?: SplitSide) => void;
};

export function useAppTabs(
  slug: string,
  teams: readonly Team[],
): AppTabsResult {
  const location: Location<unknown> = useLocation();
  const { pathname, search, hash, state } = location;
  const navigate = useNavigate();
  const storageKey = `${APP_TABS_KEY}.${slug}`;
  const here = placeOf(pathname, search, hash, state);
  const [shown, setShown] = useState(() => ({
    storageKey,
    path: here.path,
    state,
    tabs: readTabs(storageKey, here),
  }));

  let tabs = shown.tabs;
  if (shown.storageKey !== storageKey) {
    tabs = readTabs(storageKey, here);
    setShown({ storageKey, path: here.path, state, tabs });
  } else if (shown.path !== here.path || shown.state !== state) {
    tabs = visited(tabs, here);
    setShown({ ...shown, path: here.path, state, tabs });
  }

  const change = useCallback<Change>(
    (next) => setShown((current) => ({ ...current, tabs: next(current.tabs) })),
    [],
  );

  useEffect(() => {
    try {
      tabStorage().setItem(
        shown.storageKey,
        JSON.stringify(storableTabs(shown.tabs)),
      );
    } catch {}
  }, [shown]);

  const titleFor = useTitleReports(change);
  const visit = useCallback(
    (id: string, place: Place) =>
      change((current) => visited(current, place, id)),
    [change],
  );

  const show = (next: AppTabs, replace = false) => {
    change(() => next);
    const tab = activeTabOf(next);
    void navigate(tab.path, {
      replace,
      state: tab.state ?? null,
    });
  };

  const apply = (next: AppTabs) => {
    if (next.activeId === tabs.activeId) {
      change(() => next);
    } else {
      show(next);
    }
  };

  return {
    tabs: tabs.tabs,
    activeId: tabs.activeId,
    splitId: tabs.split?.id ?? null,
    panes: panesOf(tabs),
    titleFor,
    visit,
    focus: (id: string) => {
      if (id === tabs.split?.id) {
        show(focused(tabs, id), true);
      }
    },
    select: (id: string) => apply(selected(tabs, id)),
    close: (id: string) => apply(closed(tabs, id)),
    canPlace: (id: string, side: SplitSide) => placed(tabs, id, side) !== tabs,
    place: (id: string, side: SplitSide) => apply(placed(tabs, id, side)),
    hidePane: (side: SplitSide) => apply(withoutPane(tabs, side)),
    move: (id: string, to: string) =>
      change((current) => moved(current, id, to)),
    canGoBack: activeTabOf(tabs).back.length > 0,
    canGoForward: activeTabOf(tabs).forward.length > 0,
    back: () => show(back(tabs), true),
    forward: () => show(forward(tabs), true),
    open: () =>
      show(
        opened(
          tabs,
          crypto.randomUUID(),
          newTabPath(slug, teams, activeTabOf(tabs).path),
        ),
      ),
    openAt: (path: string, side?: SplitSide) => {
      const id = crypto.randomUUID();
      show(
        side === undefined
          ? opened(tabs, id, path)
          : openedOn(tabs, id, path, side),
      );
    },
  };
}
