import { CircleDashed, CircleStop, Clock } from 'lucide-react';

import { Tag } from '@/components/shared/Tag';
import { t } from '@/lib/i18n';
import type { Progress } from '@/lib/run';

export function ProgressState({ progress }: { progress: Progress }) {
  if (progress === 'stopping') {
    return (
      <Tag lead={<CircleStop className="size-3.5 shrink-0" aria-hidden />}>
        {t('shared.progressState.stopping')}
      </Tag>
    );
  }

  return progress === 'queued' ? (
    <Tag lead={<Clock className="size-3.5 shrink-0" aria-hidden />}>
      {t('shared.progressState.queued')}
    </Tag>
  ) : (
    <Tag lead={<CircleDashed className="size-3.5 shrink-0" aria-hidden />}>
      {t('shared.progressState.inProgress')}
    </Tag>
  );
}
