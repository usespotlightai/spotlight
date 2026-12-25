import { Plus } from 'lucide-react';

import { ButtonLink } from '@/components/ui/button-link';
import { t } from '@/lib/i18n';
import { addHostPath } from '@/lib/runner';

type AddHostLinkProps = {
  slug: string;
  label?: string;
};

export function AddHostLink({
  slug,
  label = t('runners.addHostLink.addAHost'),
}: AddHostLinkProps) {
  return (
    <ButtonLink to={addHostPath(slug)} variant="outline">
      <Plus aria-hidden className="size-3.5" />
      {label}
    </ButtonLink>
  );
}
