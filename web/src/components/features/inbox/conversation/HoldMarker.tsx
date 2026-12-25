import type { NoteResumptionResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import type { Note } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';

const WHERE_IT_WENT: Record<
  NoteResumptionResponseDto['next'],
  (station: string) => string
> = {
  continue: (station) =>
    t('inbox.holdMarker.itRunsAgainAtStation', { station }),
  'move-on': (station) => t('inbox.holdMarker.itMovedToStation', { station }),
  finish: () => t('inbox.holdMarker.itIsCompleted'),
};

export function HoldMarker({ note }: { note: Note }) {
  const who = note.author?.name ?? t('inbox.holdMarker.someone');

  if (note.form === 'held') {
    return (
      <p
        data-slot="hold-marker"
        className="text-center text-muted-foreground text-xs"
      >
        {t('inbox.holdMarker.whoPutTheTaskOn', { who })}
      </p>
    );
  }

  const resumption = note.resumption;

  return (
    <div
      data-slot="hold-marker"
      className="flex flex-col items-center gap-1 text-center text-muted-foreground text-xs"
    >
      <p>
        {t('inbox.holdMarker.whoResumedTheLine', { who })}
        {resumption && ` ${WHERE_IT_WENT[resumption.next](resumption.station)}`}
      </p>
      {nonEmpty(resumption?.summary) && (
        <p className="max-w-prose whitespace-pre-wrap text-foreground text-sm">
          {resumption.summary}
        </p>
      )}
    </div>
  );
}
