import { Play } from 'lucide-react';
import { useRef } from 'react';

import { RunRow } from '@/components/features/runs/RunRow';
import { TeamRunsSkeleton } from '@/components/features/runs/TeamRunsSkeleton';
import { CreateTaskLink } from '@/components/features/team/CreateTaskLink';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import { SegmentedTabs } from '@/components/shared/SegmentedTabs';
import { ShowMore } from '@/components/shared/ShowMore';
import { Disclosure } from '@/components/shell/layout/Disclosure';
import { DisclosureRow } from '@/components/shell/layout/DisclosureRow';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useReadEveryPage } from '@/hooks/api/usePagedList';
import { usePrefetchTaskJournal } from '@/hooks/api/useTaskJournal';
import { useTeamRuns } from '@/hooks/api/useTeamRuns';
import { useCollapsed } from '@/hooks/useCollapsed';
import { useListKeys } from '@/hooks/useListKeys';
import { useRunFilter } from '@/hooks/useRunFilter';
import { t } from '@/lib/i18n';
import { inboxItemPath } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { ALL_RUNS, byAge, inRunFilter, RUN_FILTERS, runPath } from '@/lib/run';
import { cn } from '@/lib/utils';

const STORAGE_KEY = 'spotlight.collapsed-run-ages';

export function TeamRuns({ slug, teamId }: { slug: string; teamId: string }) {
  const prefetch = usePrefetchTaskJournal(slug);
  const runs = useTeamRuns(teamId);
  const ages = useCollapsed(STORAGE_KEY);
  const [filter, store] = useRunFilter();
  const waiting = filter !== ALL_RUNS;
  const reading = useReadEveryPage(runs, waiting);
  const rows = useRef<HTMLDivElement>(null);
  useListKeys(rows);

  if (failed(runs)) {
    return (
      <Notice>
        <CouldNotLoad
          what={t('runs.teamRuns.loadErrorSubject')}
          retrying={runs.isFetching}
          onRetry={() => void runs.refetch()}
        />
      </Notice>
    );
  }

  if (runs.data?.length === 0) {
    return (
      <Notice>
        <EmptyState
          icon={Play}
          title={t('runs.teamRuns.emptyTitle')}
          action={<CreateTaskLink slug={slug} teamId={teamId} />}
        >
          {t('runs.teamRuns.emptyDescription')}
        </EmptyState>
      </Notice>
    );
  }

  const shown = (runs.data ?? []).filter((run) => inRunFilter(filter, run));
  const older = !waiting ? (
    <ShowMore
      list={runs}
      what={t('runs.teamRuns.olderRuns')}
      className="mt-2"
    />
  ) : runs.more.failed ? (
    <CouldNotLoad
      what={t('runs.teamRuns.olderLoadErrorSubject')}
      retrying={runs.more.loading}
      onRetry={runs.more.load}
      className="py-4"
    />
  ) : null;

  return (
    <>
      <SegmentedTabs views={RUN_FILTERS} current={filter} onChange={store} />

      {loading(runs) || (reading && shown.length === 0) ? (
        <TeamRunsSkeleton />
      ) : shown.length === 0 ? (
        <Notice>
          <div className="flex flex-col items-center gap-3">
            <EmptyState
              icon={Play}
              title={t('runs.teamRuns.waitingEmptyTitle')}
              action={
                <Button variant="outline" onClick={() => store(ALL_RUNS)}>
                  {t('runs.teamRuns.showAll')}
                </Button>
              }
            >
              {t('runs.teamRuns.waitingEmptyDescription')}
            </EmptyState>
            {older}
          </div>
        </Notice>
      ) : (
        <div ref={rows} className="contents">
          <ScrollArea
            className="min-h-0 flex-1"
            contentClassName="min-h-full flex flex-col gap-0.5 pb-1.5"
          >
            {byAge(shown).map(([age, ofAge], at) => (
              <section
                key={age}
                className={cn('flex flex-col', at === 0 && 'pt-1.5')}
              >
                <DisclosureRow
                  label={age}
                  count={ofAge.length}
                  open={ages.isExpanded(age)}
                  onToggle={() => ages.toggle(age)}
                  chevron="start"
                  className="sticky top-0 z-20 mx-1.5 h-9 w-auto bg-accent px-3 font-medium text-foreground text-xs"
                />

                <Disclosure open={ages.isExpanded(age)} className="px-1.5">
                  {ofAge.map((run) => (
                    <RunRow
                      key={run.id}
                      run={run}
                      teamId={teamId}
                      gutter
                      to={runPath(slug, teamId, run.id)}
                      onIntent={() =>
                        nonEmpty(run.taskId) && prefetch(run.taskId, [run.id])
                      }
                      taskTitle={run.taskTitle}
                      reviewTo={
                        run.review
                          ? inboxItemPath(
                              slug,
                              run.review.conversationId,
                              run.id,
                            )
                          : undefined
                      }
                    />
                  ))}
                </Disclosure>
              </section>
            ))}
            {older}
          </ScrollArea>
        </div>
      )}
    </>
  );
}
