import type { ComponentType, ReactNode } from 'react';

import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { PaneSection } from '@/components/shared/PaneSection';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { t } from '@/lib/i18n';
import { failed, type Loadable, loading } from '@/lib/query';

type AsideListProps = {
  title: string;
  icon: ComponentType<{ className?: string }>;
  // Beside the title.
  action?: ReactNode;
  // Names what could not be loaded.
  what: string;
  query: Loadable & {
    readonly isFetching: boolean;
    readonly refetch: () => Promise<unknown>;
  };
  // Shown where the list has nothing.
  empty?: string;
  // Below the list, also where it has nothing.
  footer?: ReactNode;
  // The rows, or nothing.
  children: ReactNode;
};

/** A list in the panel of an agent, with what to show until it is there. */
export function AsideList({
  title,
  icon,
  action,
  what,
  query,
  empty,
  footer,
  children,
}: AsideListProps) {
  const hasRows = Array.isArray(children) ? children.length > 0 : true;

  return (
    <PaneSection title={title} icon={icon} action={action} className="gap-1">
      {loading(query) ? (
        <LoadingStatus label={t('agents.agentAside.loading')}>
          <SkeletonLine className="ml-5.5 w-3/4 text-sm leading-7" />
        </LoadingStatus>
      ) : failed(query) ? (
        <CouldNotLoad
          what={what}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
          className="items-start pl-5.5"
        />
      ) : (
        !hasRows &&
        empty !== undefined && (
          <p className="pl-5.5 text-muted-foreground text-sm">{empty}</p>
        )
      )}
      {(hasRows || Boolean(footer)) && (
        <ul className="flex flex-col gap-0.5">
          {children}
          {footer}
        </ul>
      )}
    </PaneSection>
  );
}
