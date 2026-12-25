import type { UseQueryResult } from '@tanstack/react-query';

import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { t } from '@/lib/i18n';
import {
  type InsightsCandidates,
  type ReplayedPoint,
  replayedNote,
} from '@/lib/insights-candidates';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';

type ReplayedOverlayNoteProps = {
  stationId: string | null;
  replayed: readonly ReplayedPoint[] | null;
  drawn: boolean;
  scattered: boolean;
  hiddenFor: string | null;
  candidates: UseQueryResult<InsightsCandidates>;
};

const NOTE = 'text-muted-foreground text-xs';

export function ReplayedOverlayNote({
  stationId,
  replayed,
  drawn,
  scattered,
  hiddenFor,
  candidates,
}: ReplayedOverlayNoteProps) {
  if (!nonEmpty(stationId)) {
    return null;
  }

  if (failed(candidates)) {
    return (
      <CouldNotLoad
        what={t('insights.replayedOverlayNote.theReplayedCandidates')}
        retrying={candidates.isFetching}
        onRetry={() => void candidates.refetch()}
        className="items-start"
      />
    );
  }

  if (loading(candidates) || !replayed) {
    return null;
  }

  if (nonEmpty(hiddenFor)) {
    return (
      <p data-slot="replayed-note" className={NOTE}>
        {t('insights.replayedOverlayNote.replayedPointsShowSuccessOnly', {
          measure: hiddenFor,
        })}
      </p>
    );
  }

  return (
    <>
      {!scattered && replayed.length > 0 && (
        <p data-slot="replayed-note" className={NOTE}>
          {t('insights.replayedOverlayNote.replayedCandidatesArentDrawnNo')}
        </p>
      )}
      {drawn && (
        <p data-slot="replayed-note" className={NOTE}>
          {replayedNote(replayed)}
        </p>
      )}
    </>
  );
}
