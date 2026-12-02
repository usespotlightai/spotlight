import { createContext, useContext } from 'react';
import { useLocation } from 'react-router';

import type { BreadcrumbSegment } from '@/components/shell/layout/Breadcrumbs';
import { nonEmpty } from '@/lib/non-empty';
import { fieldOf, isRecord } from '@/lib/record';

export const isTrail = (value: unknown): value is BreadcrumbSegment[] =>
  Array.isArray(value) &&
  value.every((crumb) => isRecord(crumb) && typeof crumb.label === 'string');

export function useTrail(
  base: readonly BreadcrumbSegment[],
  own = 1,
): {
  trail: BreadcrumbSegment[];
  forward: BreadcrumbSegment[];
} {
  const location = useLocation();
  const carried: unknown = fieldOf(location.state, 'trail');
  const mine = base.slice(-own);
  const kept = isTrail(carried) ? trimToPage(carried, location.pathname) : [];
  const ancestors =
    kept.length > 0 ? kept : base.slice(0, Math.max(base.length - own, 0));

  const here = `${location.pathname}${location.search}`;
  const forwardMine = mine.map((crumb, index) =>
    index === mine.length - 1
      ? { label: crumb.label, avatar: crumb.avatar, to: here }
      : crumb,
  );

  return {
    trail: collapse([...ancestors, ...mine]),
    forward: collapse([...ancestors, ...forwardMine]),
  };
}

const pathOf = (to: string): string =>
  (to.split(/[?#]/, 1)[0] ?? to).replace(/(?<=.)\/+$/, '');

const trimToPage = (
  carried: readonly BreadcrumbSegment[],
  pathname: string,
): BreadcrumbSegment[] => {
  const page = pathOf(pathname);
  const reached = carried.findIndex(
    (crumb) => nonEmpty(crumb.to) && pathOf(crumb.to) === page,
  );

  return reached === -1 ? [...carried] : carried.slice(0, reached);
};

const collapse = (segments: BreadcrumbSegment[]): BreadcrumbSegment[] =>
  segments.filter(
    (crumb, index) =>
      !(
        index > 0 &&
        nonEmpty(crumb.to) &&
        segments[index - 1]?.to === crumb.to
      ),
  );

export const TrailContext = createContext<BreadcrumbSegment[]>([]);

export const useForwardTrail = (): BreadcrumbSegment[] =>
  useContext(TrailContext);
