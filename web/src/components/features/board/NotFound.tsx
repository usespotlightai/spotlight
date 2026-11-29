import type { ReactNode } from 'react';

import { PageNotice } from '@/components/shared/PageNotice';
import { ButtonLink } from '@/components/ui/button-link';

type NotFoundProps = {
  title: string;
  to: string;
  children: ReactNode;
};

export function NotFound({ title, to, children }: NotFoundProps) {
  return (
    <PageNotice title={title}>
      <div className="flex flex-col items-center gap-3">
        <p className="text-muted-foreground text-sm">{children}</p>

        <ButtonLink to={to} variant="outline">
          Open the team
        </ButtonLink>
      </div>
    </PageNotice>
  );
}
