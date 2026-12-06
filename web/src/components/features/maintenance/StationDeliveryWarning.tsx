import { TriangleAlert } from 'lucide-react';

import { MAINTENANCE_STATION_SETTING } from '@/lib/maintenance';

type StationDeliveryWarningProps = {
  warning: string;
  // Names the line setting that picks the station, where the person can change it.
  setting?: boolean;
};

// Why a maintenance task at this station may never reach a pull request: shown next to where the station is chosen.
export function StationDeliveryWarning({
  warning,
  setting = false,
}: StationDeliveryWarningProps) {
  return (
    <div
      role="status"
      className="flex items-start gap-2 text-muted-foreground text-sm leading-6"
    >
      <TriangleAlert
        aria-hidden
        className="mt-1 size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
      />
      <p>
        {warning}
        {setting && (
          <>
            <br />
            {MAINTENANCE_STATION_SETTING}
          </>
        )}
      </p>
    </div>
  );
}
