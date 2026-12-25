import type { ReactNode } from 'react';

import { PageNotice } from '@/components/shared/PageNotice';
import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { ButtonLink } from '@/components/ui/button-link';
import { t } from '@/lib/i18n';

type NotFoundProps = {
  title: string;
  to: string;
  action?: string;
  children: ReactNode;
};

// One shape for every address that leads nowhere: a heading that names what
// is missing (it also names the tab), why, and a way back.
export function NotFound({
  title,
  to,
  action = t('shared.notFound.openTheTeam'),
  children,
}: NotFoundProps) {
  return (
    <PageNotice title={<Breadcrumbs segments={[{ label: title }]} />}>
      <div className="flex flex-col items-center gap-3">
        <p className="text-muted-foreground text-sm">{children}</p>

        <ButtonLink to={to} variant="outline">
          {action}
        </ButtonLink>
      </div>
    </PageNotice>
  );
}
