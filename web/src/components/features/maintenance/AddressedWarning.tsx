import { TriangleAlert } from 'lucide-react';

import { Translated } from '@/components/shared/Translated';
import { t } from '@/lib/i18n';
import type { AddressedCorrections } from '@/lib/maintenance';
import { pullRequestOf } from '@/lib/pull-request-link';

type AddressedWarningProps = {
  addressed: AddressedCorrections;
};

function PullRequestNumber({ url }: { url: string }) {
  const { number, repository } = pullRequestOf(url);

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={t(
        'maintenance.addressedWarning.pullRequestNumberInRepository',
        { number, repository },
      )}
      className="text-foreground underline underline-offset-2 hover:text-foreground/80"
    >
      #{number}
    </a>
  );
}

// It says only what Spotlight saw: no new correction, not that the mistake is gone.
export function AddressedWarning({ addressed }: AddressedWarningProps) {
  const pullRequest = <PullRequestNumber url={addressed.pullRequest} />;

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
        <Translated
          message="maintenance.addressedWarning.correctionsFixedOn"
          parts={{ pullRequest }}
          values={{ count: addressed.corrections }}
        />{' '}
        {t('maintenance.addressedWarning.noOneHasCorrectedItSince', {
          count: addressed.tasksSince,
        })}{' '}
        <Translated
          message="maintenance.addressedWarning.checkWhetherItRemovedTheCause"
          parts={{ pullRequest }}
        />
      </p>
    </div>
  );
}
