import { DndContext } from '@dnd-kit/core';
import { type ReactNode, useRef } from 'react';
import { useMatch, useParams, useResolvedPath } from 'react-router';

import { InboxDragOverlay } from '@/components/features/inbox/InboxDragOverlay';
import { InboxDropZone } from '@/components/features/inbox/InboxDropZone';
import { InboxListSkeleton } from '@/components/features/inbox/InboxListSkeleton';
import { InboxRowSkeleton } from '@/components/features/inbox/InboxRowSkeleton';
import { InboxSection } from '@/components/features/inbox/InboxSection';
import { FileDropZone } from '@/components/shared/attachment/FileDropZone';
import { ShowMore } from '@/components/shared/ShowMore';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { PageOutlet } from '@/components/shell/layout/PageOutlet';
import { PaneHandle } from '@/components/shell/layout/PaneHandle';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useInbox, useResolvedInbox } from '@/hooks/api/useInbox';
import { useCollapsed } from '@/hooks/useCollapsed';
import { OPEN_DROP, RESOLVED_DROP, useInboxDrag } from '@/hooks/useInboxDrag';
import { useListKeys } from '@/hooks/useListKeys';
import { usePaneWidth } from '@/hooks/usePaneWidth';
import { useTimedFlag } from '@/hooks/useTimedFlag';
import { tabLinksOutside } from '@/lib/app-tabs';
import { t } from '@/lib/i18n';
import { entryKey, inboxPath, resolvedCountOf } from '@/lib/inbox';
import { DISCLOSURE_MS } from '@/lib/motion';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { TrailContext } from '@/lib/trail';
import { cn } from '@/lib/utils';

const SECTIONS_STORAGE_KEY = 'spotlight.inbox-sections-collapsed';
const OPEN = 'open';
const RUNNING = 'running';
const FOLLOWING = 'following';
const RESOLVED = 'resolved';

const LIST_PANE = {
  storageKey: 'spotlight.inbox-width',
  min: 240,
  max: 520,
  initial: 340,
  label: t('pages.inbox.resizeList'),
  property: '--inbox-list-width',
};

const resolvedCount = (
  resolved: ReturnType<typeof useResolvedInbox>,
  shown: number,
): ReactNode => {
  if (resolved.isPending) {
    return <SkeletonLine className="w-2" />;
  }

  return resolved.data && resolvedCountOf(shown, resolved.more.available);
};

export function Inbox() {
  const { slug } = useParams();
  const listing = useMatch(useResolvedPath('.').pathname);
  const inbox = useInbox(slug);
  const {
    resizing: listResizing,
    paneRef: listRef,
    handleProps: listHandle,
  } = usePaneWidth<HTMLDivElement>(LIST_PANE);
  const sections = useCollapsed(SECTIONS_STORAGE_KEY, [
    RUNNING,
    FOLLOWING,
    RESOLVED,
  ]);
  const animating = useTimedFlag(DISCLOSURE_MS);
  const toggle = (section: string) => {
    animating.raise();
    sections.toggle(section);
  };
  const section = (id: string) => ({
    open: sections.isExpanded(id),
    onToggle: () => toggle(id),
  });
  const resolvedInbox = useResolvedInbox(slug);
  const rows = useRef<HTMLDivElement>(null);
  useListKeys(rows);
  const open = inbox.data ?? [];
  const opened = new Set(open.map(entryKey));
  const entries = [
    ...open,
    ...(resolvedInbox.data ?? []).filter((each) => !opened.has(entryKey(each))),
  ];
  const drag = useInboxDrag(slug, entries);
  const nothingToList =
    failed(inbox) ||
    (inbox.data?.length === 0 && resolvedInbox.data?.length === 0);
  const showsOutlet = !listing || nothingToList;

  if (!nonEmpty(slug)) {
    return null;
  }

  const waiting = entries.filter((each) => each.section === OPEN);
  const working = entries.filter((each) => each.section === RUNNING);
  const following = entries.filter((each) => each.section === FOLLOWING);
  const done = entries.filter((each) => each.section === RESOLVED);

  return (
    <TrailContext
      value={[{ label: t('pages.inbox.title'), to: inboxPath(slug) }]}
    >
      <FileDropZone className="flex min-h-0 flex-1 flex-col rounded-lg">
        <div
          {...tabLinksOutside(inboxPath(slug))}
          className={cn(
            'flex min-h-0 flex-1',
            listResizing && 'cursor-col-resize select-none',
          )}
        >
          <div
            ref={listRef}
            className={cn(
              'relative w-full shrink-0 flex-col @3xl/pane:flex @3xl/pane:w-(--inbox-list-width) @3xl/pane:border-r-[0.5px] @3xl/pane:border-border',
              showsOutlet ? 'hidden' : 'flex',
            )}
          >
            <PageHeader
              title={
                <Breadcrumbs segments={[{ label: t('pages.inbox.title') }]} />
              }
              heading={Boolean(listing)}
              trailLabel={t('pages.inbox.listLabel')}
            />

            <DndContext sensors={drag.sensors} {...drag.handlers}>
              <div ref={rows} className="contents">
                <ScrollArea
                  className="min-h-0 flex-1"
                  scrollbar={animating.on ? 'hidden' : 'while-scrolling'}
                  contentClassName="min-h-full flex flex-col gap-0.5 p-2"
                >
                  {loading(inbox) && (
                    <InboxListSkeleton
                      open={section(OPEN)}
                      running={section(RUNNING)}
                      resolved={section(RESOLVED)}
                    />
                  )}

                  {inbox.data && (
                    <InboxDropZone id={OPEN_DROP}>
                      <InboxSection
                        slug={slug}
                        label={t('pages.inbox.open')}
                        entries={waiting}
                        {...section(OPEN)}
                      />
                    </InboxDropZone>
                  )}

                  {inbox.data && (
                    <div className="mt-auto pt-4">
                      <InboxSection
                        slug={slug}
                        label={t('pages.inbox.running')}
                        entries={working}
                        {...section(RUNNING)}
                      />

                      {following.length > 0 && (
                        <InboxSection
                          slug={slug}
                          label={t('pages.inbox.following')}
                          entries={following}
                          {...section(FOLLOWING)}
                        />
                      )}

                      <InboxDropZone id={RESOLVED_DROP}>
                        <InboxSection
                          slug={slug}
                          label={t('pages.inbox.resolved')}
                          entries={done}
                          count={resolvedCount(resolvedInbox, done.length)}
                          {...section(RESOLVED)}
                          after={
                            <ShowMore
                              list={resolvedInbox}
                              what={t('pages.inbox.resolvedItems')}
                              skeleton={<InboxRowSkeleton />}
                            />
                          }
                        />
                      </InboxDropZone>
                    </div>
                  )}
                </ScrollArea>
              </div>

              <InboxDragOverlay slug={slug} entry={drag.dragged} />
            </DndContext>

            <PaneHandle
              {...listHandle}
              edge="right"
              resizing={listResizing}
              className="hidden @3xl/pane:block"
            />
          </div>

          <div
            className={cn(
              'min-w-0 flex-1 flex-col @3xl/pane:flex',
              showsOutlet ? 'flex' : 'hidden',
            )}
          >
            <PageOutlet what={t('pages.inbox.itemLoadErrorSubject')} centered />
          </div>
        </div>
      </FileDropZone>
    </TrailContext>
  );
}
