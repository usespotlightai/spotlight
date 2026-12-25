import { FoldedVisitRow } from '@/components/features/inbox/conversation/FoldedVisitRow';
import { t } from '@/lib/i18n';
import type { ConversationItem, FoldedVisit, RunJournal } from '@/lib/inbox';

type FoldedVisitsProps = {
  visits: readonly FoldedVisit[];
  item: ConversationItem;
  worked: readonly RunJournal[];
};

export function FoldedVisits({ visits, item, worked }: FoldedVisitsProps) {
  return (
    <div
      aria-label={t('inbox.foldedVisits.otherStationVisits')}
      role="group"
      className="flex flex-col gap-0.5"
    >
      {visits.map((visit) => (
        <FoldedVisitRow
          key={visit.first.position}
          visit={visit}
          item={item}
          worked={worked}
        />
      ))}
    </div>
  );
}
