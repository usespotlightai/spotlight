import { CloudOff } from 'lucide-react';

import { EmptyState } from '@/components/shared/EmptyState';

export function InsightsNotSaved() {
  return (
    <EmptyState
      icon={CloudOff}
      title="Not saved in this browser"
      className="mx-auto mt-16"
    >
      These numbers load when the connection is back.
    </EmptyState>
  );
}
