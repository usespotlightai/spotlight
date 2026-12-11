import { FlaskConical } from 'lucide-react';

import {
  ATTENTION_ICON,
  AttentionRow,
} from '@/components/features/stations/activity/AttentionRow';
import {
  endedCalibrationDetailOf,
  endedCalibrationTitleOf,
  type StationRunningReplays,
} from '@/lib/station-open-work';

// How the station's last calibration ended and what it cost, which its running row showed only while it ran.
export function LastCalibration({
  running,
}: {
  running: StationRunningReplays | undefined;
}) {
  const ended = running?.lastCalibration ?? null;

  if (ended === null) {
    return null;
  }

  const title = endedCalibrationTitleOf(ended);

  return (
    <ul aria-label={title} className="text-sm">
      <AttentionRow
        icon={
          <FlaskConical
            aria-hidden
            className={`${ATTENTION_ICON} text-muted-foreground`}
          />
        }
        title={title}
        detail={endedCalibrationDetailOf(ended)}
      />
    </ul>
  );
}
