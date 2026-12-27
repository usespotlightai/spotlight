import type { UseQueryResult } from '@tanstack/react-query';
import { FlaskConical } from 'lucide-react';

import {
  ATTENTION_ICON,
  AttentionRow,
} from '@/components/features/stations/activity/AttentionRow';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import type { StationCalibrationResponseDto } from '@/lib/api';
import { notFound } from '@/lib/error';
import { t } from '@/lib/i18n';
import { failed } from '@/lib/query';
import {
  answerReplayDetailOf,
  answerReplayNoteOf,
  answerReplayTitleOf,
} from '@/lib/station-open-work';

type CalibrationQuery = Pick<
  UseQueryResult<StationCalibrationResponseDto>,
  'data' | 'isPending' | 'errorUpdateCount' | 'isFetching' | 'refetch'
> & { error: unknown };

// The second replay Spotlight starts after a calibration, which no search needs to have asked for: what it reads and costs.
export function AnswerReplay({
  calibration,
}: {
  calibration: CalibrationQuery;
}) {
  if (failed(calibration)) {
    // A station with no replay set or live config yet has no calibration to read.
    return notFound(calibration.error) ? null : (
      <CouldNotLoad
        what={t('stations.stationOpenWork.answerReplayLoadErrorSubject')}
        retrying={calibration.isFetching}
        onRetry={() => void calibration.refetch()}
        className="py-2"
      />
    );
  }

  const oracle = calibration.data?.oracle ?? null;

  if (oracle === null) {
    return null;
  }

  return (
    <ul
      aria-label={t('stations.stationOpenWork.answerReplayLabel')}
      className="text-sm"
    >
      <AttentionRow
        icon={
          <FlaskConical
            aria-hidden
            className={`${ATTENTION_ICON} text-muted-foreground`}
          />
        }
        title={answerReplayTitleOf(oracle)}
        detail={answerReplayDetailOf(oracle)}
        notes={[answerReplayNoteOf(oracle)]}
      />
    </ul>
  );
}
