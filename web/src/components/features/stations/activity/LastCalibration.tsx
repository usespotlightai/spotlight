import { FlaskConical } from 'lucide-react';

import {
  ATTENTION_ICON,
  AttentionRow,
} from '@/components/features/stations/activity/AttentionRow';
import {
  endedCalibrationDetailOf,
  LAST_CALIBRATION_TITLE,
  type StationRunningReplays,
} from '@/lib/station-open-work';

// What the station's last calibration cost once it ended, which its running row showed only while it ran.
export function LastCalibration({
  running,
}: {
  running: StationRunningReplays | undefined;
}) {
  const ended = running?.lastCalibration ?? null;

  if (ended === null) {
    return null;
  }

  return (
    <ul aria-label={LAST_CALIBRATION_TITLE} className="text-sm">
      <AttentionRow
        icon={
          <FlaskConical
            aria-hidden
            className={`${ATTENTION_ICON} text-muted-foreground`}
          />
        }
        title={LAST_CALIBRATION_TITLE}
        detail={endedCalibrationDetailOf(ended)}
      />
    </ul>
  );
}
