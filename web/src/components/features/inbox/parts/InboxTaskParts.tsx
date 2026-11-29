import type { RefObject } from 'react';

import { StationAlertCard } from '@/components/features/inbox/alerts/StationAlertCard';
import { ProposedMemories } from '@/components/features/inbox/memories/ProposedMemories';
import { JudgeQuestionPart } from '@/components/features/inbox/parts/JudgeQuestionPart';
import { RunProposedTasks } from '@/components/features/inbox/proposals/RunProposedTasks';
import { type InboxItem, type InboxPart, requestPartsOf } from '@/lib/inbox';
import { SettledPartContext } from '@/lib/settled-part';
import { cn } from '@/lib/utils';

type InboxTaskPartsProps = {
  slug: string;
  item: InboxItem;
  openAt?: string | null;
  awaiting?: RefObject<Set<number>>;
};

const scrolledTo = (node: HTMLElement | null): void => {
  node?.scrollIntoView({ block: 'start' });
};

const HEADED_BY_SUMMARY: ReadonlySet<InboxPart['form']> = new Set([
  'memories',
  'task-proposals',
]);

const PART_TITLES: Record<NonNullable<InboxPart['form']>, string> = {
  'judge-disagreement': 'Judge question',
  memories: 'Proposed memories',
  alert: 'Station alert',
  'task-proposals': 'Proposed tasks',
};

function PartBody({
  slug,
  item,
  part,
  awaiting,
}: {
  slug: string;
  item: InboxItem;
  part: InboxPart;
  awaiting?: RefObject<Set<number>>;
}) {
  const about = part.about ?? '';

  switch (part.form) {
    case 'judge-disagreement':
      return (
        <JudgeQuestionPart
          slug={slug}
          teamId={item.teamId}
          disagreementId={about}
        />
      );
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
      return (
        <StationAlertCard slug={slug} teamId={item.teamId} alertId={about} />
      );
    case 'task-proposals':
      return (
        <RunProposedTasks
          slug={slug}
          teamId={item.teamId}
          taskId={item.taskId}
          runId={about}
          awaiting={awaiting}
        />
      );
    case null:
      return null;
  }
}

export function InboxTaskParts({
  slug,
  item,
  openAt = null,
  awaiting,
}: InboxTaskPartsProps) {
  const parts = requestPartsOf(item);

  if (parts.length === 0) {
    return null;
  }

  return (
    <ol aria-label="Also waiting on this task" className="flex flex-col gap-6">
      {parts.map((part) => {
        const titled = !HEADED_BY_SUMMARY.has(part.form);

        return (
          <li
            key={part.id}
            ref={part.id === openAt ? scrolledTo : undefined}
            data-part={part.id}
            aria-label={PART_TITLES[part.form ?? 'judge-disagreement']}
            className={cn('flex flex-col gap-2', !part.open && 'opacity-80')}
          >
            {(titled || part.unread || !part.open) && (
              <p className="flex items-center gap-2 text-muted-foreground text-xs">
                {titled && (
                  <span className="font-medium">
                    {PART_TITLES[part.form ?? 'judge-disagreement']}
                  </span>
                )}
                {part.unread && (
                  <span className="font-medium text-primary">New</span>
                )}
                {!part.open && <span>Resolved</span>}
              </p>
            )}

            <SettledPartContext value={!part.open}>
              <PartBody
                slug={slug}
                item={item}
                part={part}
                awaiting={awaiting}
              />
            </SettledPartContext>
          </li>
        );
      })}
    </ol>
  );
}
