import { StationAlert } from '@/components/features/inbox/alerts/StationAlert';
import { ProposedMemories } from '@/components/features/inbox/memories/ProposedMemories';
import { RunProposedTasks } from '@/components/features/inbox/proposals/RunProposedTasks';
import type { ProposalWaits } from '@/hooks/useProposalWaits';
import { t } from '@/lib/i18n';
import {
  type InboxItem,
  type InboxRequestPart,
  requestPartsOf,
} from '@/lib/inbox';
import { SettledPartContext } from '@/lib/settled-part';
import { cn } from '@/lib/utils';

type InboxTaskPartsProps = {
  slug: string;
  item: InboxItem;
  openAt?: string | null;
  waits?: ProposalWaits;
};

const scrolledTo = (node: HTMLElement | null): void => {
  node?.scrollIntoView({ block: 'start' });
};

const HEADED_BY_SUMMARY: ReadonlySet<InboxRequestPart['form']> = new Set([
  'memories',
  'task-proposals',
]);

const PART_TITLES: Record<InboxRequestPart['form'], string> = {
  memories: t('inbox.inboxTaskParts.proposedMemories'),
  alert: t('inbox.inboxTaskParts.stationAlert'),
  'task-proposals': t('inbox.inboxTaskParts.proposedTasks'),
};

function PartBody({
  slug,
  item,
  part,
  waits,
}: {
  slug: string;
  item: InboxItem;
  part: InboxRequestPart;
  waits?: ProposalWaits;
}) {
  const about = part.about ?? '';

  switch (part.form) {
    case 'memories':
      return (
        <ProposedMemories
          slug={slug}
          teamId={item.teamId}
          taskId={item.taskId}
          runId={about}
          runTitle={item.title}
        />
      );
    case 'alert':
      return <StationAlert slug={slug} teamId={item.teamId} alertId={about} />;
    case 'task-proposals':
      return (
        <RunProposedTasks
          slug={slug}
          teamId={item.teamId}
          taskId={item.taskId}
          runId={about}
          waits={waits}
        />
      );
  }
}

export function InboxTaskParts({
  slug,
  item,
  openAt = null,
  waits,
}: InboxTaskPartsProps) {
  const parts = requestPartsOf(item);

  if (parts.length === 0) {
    return null;
  }

  return (
    <ol
      aria-label={t('inbox.inboxTaskParts.alsoWaitingOnThisTask')}
      className="flex flex-col gap-6"
    >
      {parts.map((part) => {
        const titled = !HEADED_BY_SUMMARY.has(part.form);

        return (
          <li
            key={part.id}
            ref={part.id === openAt ? scrolledTo : undefined}
            data-part={part.id}
            aria-label={PART_TITLES[part.form]}
            className={cn('flex flex-col gap-2', !part.open && 'opacity-80')}
          >
            {(titled || part.unread || !part.open) && (
              <p className="flex items-center gap-2 text-muted-foreground text-xs">
                {titled && (
                  <span className="font-medium">{PART_TITLES[part.form]}</span>
                )}
                {part.unread && (
                  <span className="font-medium text-primary">
                    {t('inbox.inboxTaskParts.new')}
                  </span>
                )}
                {!part.open && (
                  <span>{t('inbox.inboxTaskParts.resolved')}</span>
                )}
              </p>
            )}

            <SettledPartContext value={!part.open}>
              <PartBody slug={slug} item={item} part={part} waits={waits} />
            </SettledPartContext>
          </li>
        );
      })}
    </ol>
  );
}
