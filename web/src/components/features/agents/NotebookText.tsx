import { NotebookText as NotebookIcon } from 'lucide-react';

import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { Notice } from '@/components/shared/Notice';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { useNotebook } from '@/hooks/api/useNotebook';
import { t } from '@/lib/i18n';
import type { TeamAgent } from '@/lib/team-agent';

type NotebookTextProps = {
  agent: TeamAgent;
  query: ReturnType<typeof useNotebook>;
};

/** One version of a notebook, to read. */
export function NotebookText({ agent, query }: NotebookTextProps) {
  return (
    <>
      {query.isError && !query.data ? (
        <Notice>
          <CouldNotLoad
            what={t('agents.notebook.loadErrorSubject')}
            retrying={query.isFetching}
            onRetry={() => void query.refetch()}
          />
        </Notice>
      ) : !query.data ? (
        <LoadingStatus
          label={t('agents.notebook.loading')}
          className="flex flex-col px-5 py-3"
        >
          <SkeletonLine className="w-1/2 text-sm leading-6" />
          <SkeletonLine className="w-4/5 text-sm leading-6" />
          <SkeletonLine className="w-3/5 text-sm leading-6" />
        </LoadingStatus>
      ) : query.data.body.trim() === '' ? (
        <Notice>
          <EmptyState icon={NotebookIcon} title={t('agents.notebook.empty')}>
            {t('agents.notebook.emptyDescription', { name: agent.name })}
          </EmptyState>
        </Notice>
      ) : (
        <ScrollArea
          className="min-h-0 flex-1"
          contentClassName="px-5 pt-2 pb-6"
        >
          <MarkdownEditor
            key={query.data.revision}
            readOnly
            keepLineBreaks
            initialValue={query.data.body}
            placeholder=""
            ariaLabel={t('agents.notebook.label', { name: agent.name })}
            className="border-none bg-transparent p-0"
          />
        </ScrollArea>
      )}
    </>
  );
}
