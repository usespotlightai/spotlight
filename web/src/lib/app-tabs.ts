import {
  ChartNoAxesColumn,
  Inbox,
  type LucideIcon,
  MessagesSquare,
  Package,
  Play,
  Settings2,
  Shapes,
  Spool,
} from 'lucide-react';
import { matchPath } from 'react-router';

import type { BreadcrumbSegment } from '@/components/shell/layout/Breadcrumbs';
import { t } from '@/lib/i18n';
import { inboxPath } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { fieldOf, isRecord } from '@/lib/record';
import { type Team, teamPath } from '@/lib/team';
import { firstAgentPath } from '@/lib/team-agent';
import { isTrail } from '@/lib/trail';
import { workspacePath } from '@/lib/workspace';

export const APP_TABS_KEY = 'spotlight.tabs';

export const NEW_TAB_TITLE = t('common.appTabs.newTab');

export const TAB_HISTORY_LIMIT = 50;

export type AppTab = {
  readonly id: string;
  readonly path: string;
  readonly title: string | null;
  // The place the page is in, for the window title. Not stored: the page
  // reports it again when it shows.
  readonly within?: string;
  readonly titledAt?: string;
  readonly state?: unknown;
  readonly back: readonly Place[];
  readonly forward: readonly Place[];
};

/** A page that a link can open in a tab. */
export type TabLink = { readonly path: string; readonly title: string };

export type SplitSide = 'left' | 'right';

type Split = {
  readonly id: string;
  readonly side: SplitSide;
};

export type AppTabs = {
  readonly tabs: readonly AppTab[];
  readonly activeId: string;
  readonly split: Split | null;
};

export type Panes = {
  readonly left: string;
  readonly right?: string;
};

export type Place = {
  readonly path: string;
  readonly state?: unknown;
};

export const placeAt = (path: string, state: unknown): Place =>
  state === null || state === undefined ? { path } : { path, state };

export type ShownTabs = Pick<AppTabs, 'tabs' | 'activeId'>;

export const activeTabOf = (tabs: ShownTabs): AppTab =>
  tabs.tabs.find((tab) => tab.id === tabs.activeId) ?? tabs.tabs[0];

const firstTabs = (id: string, place: Place): AppTabs => ({
  tabs: [{ id, title: null, back: [], forward: [], ...place }],
  activeId: id,
  split: null,
});

const changeTab = (
  tabs: AppTabs,
  id: string | undefined,
  change: (tab: AppTab) => AppTab,
): AppTabs => ({
  ...tabs,
  tabs: tabs.tabs.map((tab) => (tab.id === id ? change(tab) : tab)),
});

export const visited = (
  tabs: AppTabs,
  place: Place,
  id: string | undefined = tabs.activeId,
): AppTabs =>
  changeTab(tabs, id, (tab) => {
    if (place.path === tab.path) {
      return {
        id: tab.id,
        title: tab.title,
        within: tab.within,
        titledAt: tab.titledAt,
        back: tab.back,
        forward: tab.forward,
        ...placeAt(place.path, place.state),
      };
    }

    return {
      id: tab.id,
      title: tab.title,
      within: tab.within,
      titledAt: tab.titledAt,
      ...place,
      back: [...tab.back, placeAt(tab.path, tab.state)].slice(
        -TAB_HISTORY_LIMIT,
      ),
      forward: [],
    };
  });

const tabWith = (tabs: AppTabs, id: string | undefined): AppTab | undefined =>
  tabs.tabs.find((tab) => tab.id === id);

export const back = (
  tabs: AppTabs,
  id: string | undefined = tabs.activeId,
): AppTabs =>
  (tabWith(tabs, id)?.back.length ?? 0) === 0
    ? tabs
    : changeTab(tabs, id, (tab) => {
        const previous = tab.back.at(-1);

        return previous !== undefined
          ? {
              id: tab.id,
              title: tab.title,
              within: tab.within,
              titledAt: tab.titledAt,
              ...previous,
              back: tab.back.slice(0, -1),
              forward: [placeAt(tab.path, tab.state), ...tab.forward].slice(
                0,
                TAB_HISTORY_LIMIT,
              ),
            }
          : tab;
      });

export const forward = (
  tabs: AppTabs,
  id: string | undefined = tabs.activeId,
): AppTabs =>
  (tabWith(tabs, id)?.forward.length ?? 0) === 0
    ? tabs
    : changeTab(tabs, id, (tab) => {
        const next = tab.forward.at(0);

        return next !== undefined
          ? {
              id: tab.id,
              title: tab.title,
              within: tab.within,
              titledAt: tab.titledAt,
              ...next,
              back: [...tab.back, placeAt(tab.path, tab.state)].slice(
                -TAB_HISTORY_LIMIT,
              ),
              forward: tab.forward.slice(1),
            }
          : tab;
      });

export const titled = (
  tabs: AppTabs,
  title: string,
  id: string | undefined = tabs.activeId,
  within?: string,
): AppTabs =>
  changeTab(tabs, id, (tab) =>
    tab.title === title && tab.within === within && tab.titledAt === tab.path
      ? tab
      : { ...tab, title, within, titledAt: tab.path },
  );

export const shownTitleOf = (tab: AppTab): Pick<AppTab, 'title' | 'within'> =>
  tab.titledAt === tab.path
    ? { title: tab.title, within: tab.within }
    : { title: null };

const added = (tabs: AppTabs, id: string, path: string): AppTabs => ({
  ...tabs,
  tabs: [...tabs.tabs, { id, path, title: null, back: [], forward: [] }],
});

export const opened = (tabs: AppTabs, id: string, path: string): AppTabs => ({
  ...added(tabs, id, path),
  activeId: id,
});

const opposite = (side: SplitSide): SplitSide =>
  side === 'left' ? 'right' : 'left';

const shownSideBySide = (
  tabs: readonly AppTab[],
  activeId: string,
  split: Split | null,
): AppTabs => ({
  tabs,
  activeId,
  split: split !== null && split.id !== activeId ? split : null,
});

export const panesOf = ({ activeId, split }: AppTabs): Panes => {
  if (split === null) {
    return { left: activeId };
  }

  return split.side === 'left'
    ? { left: split.id, right: activeId }
    : { left: activeId, right: split.id };
};

export const focused = (tabs: AppTabs, id: string): AppTabs =>
  tabs.split !== null && id === tabs.split.id
    ? shownSideBySide(tabs.tabs, id, {
        id: tabs.activeId,
        side: opposite(tabs.split.side),
      })
    : tabs;

export const selected = (tabs: AppTabs, id: string): AppTabs => {
  if (!tabs.tabs.some((tab) => tab.id === id)) {
    return tabs;
  }

  return id === tabs.split?.id ? focused(tabs, id) : { ...tabs, activeId: id };
};

const neighbourOf = (tabs: AppTabs, id: string): AppTab | undefined => {
  const at = tabs.tabs.findIndex((tab) => tab.id === id);
  const rest = tabs.tabs.filter((tab) => tab.id !== id);

  return rest[Math.min(at, rest.length - 1)];
};

export const placed = (tabs: AppTabs, id: string, side: SplitSide): AppTabs => {
  const panes = panesOf(tabs);
  const there = panes[side];
  const other = opposite(side);

  if (!tabs.tabs.some((tab) => tab.id === id) || there === id) {
    return tabs;
  }

  const stays =
    panes[other] === id
      ? (there ?? neighbourOf(tabs, id)?.id)
      : (panes[other] ?? tabs.activeId);

  return nonEmpty(stays)
    ? shownSideBySide(tabs.tabs, id, { id: stays, side: other })
    : tabs;
};

export const openedOn = (
  tabs: AppTabs,
  id: string,
  path: string,
  side: SplitSide,
): AppTabs => placed(added(tabs, id, path), id, side);

export const withoutPane = (tabs: AppTabs, side: SplitSide): AppTabs => {
  const kept = panesOf(tabs)[opposite(side)];

  return nonEmpty(kept) ? shownSideBySide(tabs.tabs, kept, null) : tabs;
};

export const moved = (tabs: AppTabs, id: string, to: string): AppTabs => {
  const from = tabs.tabs.findIndex((tab) => tab.id === id);
  const at = tabs.tabs.findIndex((tab) => tab.id === to);

  if (from === -1 || at === -1 || from === at) {
    return tabs;
  }

  const rest = tabs.tabs.filter((tab) => tab.id !== id);

  return {
    ...tabs,
    tabs: [...rest.slice(0, at), tabs.tabs[from], ...rest.slice(at)],
  };
};

export const closed = (tabs: AppTabs, id: string): AppTabs => {
  const neighbour = neighbourOf(tabs, id);

  if (!neighbour || !tabs.tabs.some((tab) => tab.id === id)) {
    return tabs;
  }

  const rest = tabs.tabs.filter((tab) => tab.id !== id);

  if (id === tabs.activeId) {
    return shownSideBySide(rest, tabs.split?.id ?? neighbour.id, null);
  }

  return shownSideBySide(
    rest,
    tabs.activeId,
    id === tabs.split?.id ? null : tabs.split,
  );
};

const TEAM_PATTERNS = [
  '/w/:slug/team/:teamId/*',
  '/w/:slug/settings/team/:teamId/*',
];

const pathnameOf = (path: string): string => path.split(/[?#]/)[0] ?? path;

const teamIdAt = (path: string): string | undefined =>
  TEAM_PATTERNS.map((pattern) => matchPath(pattern, pathnameOf(path))).find(
    Boolean,
  )?.params.teamId;

export const newTabPath = (
  slug: string,
  teams: readonly Team[],
  from: string,
): string => {
  const here = teamIdAt(from);
  const team = teams.find((each) => each.id === here) ?? teams.at(0);

  if (team === undefined) {
    return inboxPath(slug);
  }

  return team.agents?.length === 0
    ? teamPath(slug, team.id)
    : firstAgentPath(slug, team.id);
};

export const tabPathOf = (
  href: string,
  origin: string,
  slug: string,
): string | null => {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }

  const workspace = workspacePath(slug);
  const inWorkspace =
    url.pathname === workspace || url.pathname.startsWith(`${workspace}/`);

  return url.origin === origin && inWorkspace
    ? `${url.pathname}${url.search}${url.hash}`
    : null;
};

export const TAB_LINKS_ATTRIBUTE = 'data-links-open-tabs-outside';

export const tabLinksOutside = (
  path: string,
): Record<typeof TAB_LINKS_ATTRIBUTE, string> => ({
  [TAB_LINKS_ATTRIBUTE]: path,
});

const TAB_PATH_ATTRIBUTE = 'data-tab-path';

/** For a link that shows its page beside another one, and alone in a tab. */
export const tabPathAttribute = (
  path: string | undefined,
): { [TAB_PATH_ATTRIBUTE]?: string } => ({ [TAB_PATH_ATTRIBUTE]: path });

const LINK_DATA = 'tabLink';

export const tabLinkData = (link: TabLink): Record<string, unknown> => ({
  [LINK_DATA]: link,
});

/** The link that is dragged. Null for a tab. */
export const tabLinkIn = (data: unknown): TabLink | null => {
  const link = fieldOf(data, LINK_DATA);

  return isRecord(link) &&
    typeof link.path === 'string' &&
    typeof link.title === 'string'
    ? { path: link.path, title: link.title }
    : null;
};

// `path` is what a tab opens, and `href` the address of the link.
export type WorkspaceLink = { readonly href: string; readonly path: string };

const LINK_ATTRIBUTE = 'data-link';

const hrefAt = (target: Element | null, origin: string): string | null => {
  const holder = target?.closest(`a[href], [${LINK_ATTRIBUTE}]`);

  if (holder instanceof HTMLAnchorElement) {
    return holder.hasAttribute('download') ? null : holder.href;
  }

  const path = holder?.getAttribute(LINK_ATTRIBUTE);

  return nonEmpty(path) ? new URL(path, origin).href : null;
};

export const workspaceLinkAt = (
  target: Element | null,
  origin: string,
  slug: string,
): WorkspaceLink | null => {
  const href = hrefAt(target, origin);
  if (!nonEmpty(href)) {
    return null;
  }
  const own = target
    ?.closest(`[${TAB_PATH_ATTRIBUTE}]`)
    ?.getAttribute(TAB_PATH_ATTRIBUTE);
  const path = tabPathOf(nonEmpty(own) ? own : href, origin, slug);

  return nonEmpty(path) ? { href, path } : null;
};

const TAB_ICONS: readonly (readonly [string, LucideIcon])[] = [
  ['/w/:slug/inbox/*', Inbox],
  ['/w/:slug/agents', Shapes],
  ['/w/:slug/settings/*', Settings2],
  ['/w/:slug/team/:teamId/agent/*', MessagesSquare],
  ['/w/:slug/team/:teamId/agents/:agentId/settings', Settings2],
  ['/w/:slug/team/:teamId/agents/*', MessagesSquare],
  ['/w/:slug/team/:teamId/runs/*', Play],
  ['/w/:slug/team/:teamId/insights/*', ChartNoAxesColumn],
  ['/w/:slug/team/:teamId/memory/*', Spool],
];

export const tabIconOf = (path: string): LucideIcon =>
  TAB_ICONS.find(([pattern]) => matchPath(pattern, pathnameOf(path)))?.[1] ??
  Package;

const trailOf = (state: unknown): BreadcrumbSegment[] | undefined => {
  const trail = fieldOf(state, 'trail');

  return isTrail(trail) && trail.length > 0 ? trail : undefined;
};

const storablePlace = (place: Place): Place => {
  const trail = trailOf(place.state);

  return trail !== undefined
    ? { path: place.path, state: { trail } }
    : { path: place.path };
};

const placesOf = (value: unknown): Place[] =>
  Array.isArray(value)
    ? value
        .filter(
          (place): place is Place =>
            isRecord(place) && typeof place.path === 'string',
        )
        .map(storablePlace)
    : [];

const tabOf = (value: unknown): AppTab | null => {
  const tab = value;

  if (
    !isRecord(tab) ||
    typeof tab.id !== 'string' ||
    typeof tab.path !== 'string'
  ) {
    return null;
  }

  return {
    id: tab.id,
    title: typeof tab.title === 'string' ? tab.title : null,
    ...storablePlace({ path: tab.path, state: tab.state }),
    back: placesOf(tab.back).slice(-TAB_HISTORY_LIMIT),
    forward: placesOf(tab.forward).slice(0, TAB_HISTORY_LIMIT),
  };
};

export const storableTabs = (tabs: AppTabs): AppTabs => ({
  ...tabs,
  tabs: tabs.tabs.map((tab) => ({
    id: tab.id,
    title: tab.title,
    ...storablePlace(tab),
    back: tab.back.map(storablePlace),
    forward: tab.forward.map(storablePlace),
  })),
});

export const storedTabs = (
  stored: string | null,
  id: string,
  here: Place,
): AppTabs => {
  try {
    const parsed: unknown = JSON.parse(stored ?? 'null');
    const storedList = fieldOf(parsed, 'tabs');
    const tabs = Array.isArray(storedList)
      ? storedList.map(tabOf).filter((tab): tab is AppTab => tab !== null)
      : [];
    const showing = tabs.find((tab) => tab.path === here.path);
    const active =
      tabs.find((tab) => tab.id === fieldOf(parsed, 'activeId')) ?? tabs.at(0);
    const split = fieldOf(parsed, 'split');
    const splitTab = tabs.find((tab) => tab.id === fieldOf(split, 'id'));

    if (active === undefined) {
      return firstTabs(id, here);
    }

    const remembered = shownSideBySide(
      tabs,
      active.id,
      splitTab
        ? {
            id: splitTab.id,
            side: fieldOf(split, 'side') === 'left' ? 'left' : 'right',
          }
        : null,
    );

    return showing !== undefined
      ? selected(remembered, showing.id)
      : remembered;
  } catch {
    return firstTabs(id, here);
  }
};
