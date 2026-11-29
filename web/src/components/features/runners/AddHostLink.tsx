import { Plus } from 'lucide-react';

import { ButtonLink } from '@/components/ui/button-link';
import { addHostPath } from '@/lib/runner';

type AddHostLinkProps = {
  slug: string;
  label?: string;
};

export function AddHostLink({ slug, label = 'Add a host' }: AddHostLinkProps) {
  return (
    <ButtonLink to={addHostPath(slug)} variant="outline">
      <Plus aria-hidden className="size-3.5" />
      {label}
    </ButtonLink>
  );
}
