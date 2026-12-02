import { createContext, useContext, useEffect } from 'react';

import { nonEmpty } from '@/lib/non-empty';

// What a page is called: its own name, and the place it is in (the line of a
// task, the task of a run). The tab shows the name; the window title shows
// both (QA R6-30).
export type TabTitle = {
  readonly name: string;
  readonly within?: string;
};

export type ReportTitle = (title: TabTitle) => () => void;

export const TabTitleContext = createContext<ReportTitle>(() => () => {});

export function useTabTitle(name: string | undefined, within?: string): void {
  const report = useContext(TabTitleContext);

  useEffect(
    () => (nonEmpty(name) ? report({ name, within }) : undefined),
    [report, name, within],
  );
}

const PRODUCT = 'Spotlight';

const SEPARATOR = ' | ';

export const windowTitleOf = (
  page: { readonly title: string | null; readonly within?: string | null },
  workspace: string | undefined,
): string => {
  const place = nonEmpty(page.within) ? page.within : workspace;
  const parts = [page.title, place].filter(nonEmpty);
  const unique = parts.filter((part, at) => parts.indexOf(part) === at);

  return unique.length > 0 ? unique.join(SEPARATOR) : PRODUCT;
};
