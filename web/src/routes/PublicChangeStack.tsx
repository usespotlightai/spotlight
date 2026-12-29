import { useLocation, useParams } from 'react-router';

import { PublicChangeStackPage } from '@/components/features/changes/ChangeStackPage';
import { ChangeStackSkeleton } from '@/components/features/changes/ChangeStackSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { Logo } from '@/components/shared/icons';
import { PageNotice } from '@/components/shared/PageNotice';
import { ButtonLink } from '@/components/ui/button-link';
import {
  usePublicRunChangeStacks,
  usePublicTaskChangeStacks,
} from '@/hooks/api/usePublicChangeStacks';
import { useSession } from '@/hooks/api/useSession';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { catchingUp, failed, loading } from '@/lib/query';

export function PublicChangeStack() {
  const { data: session } = useSession();
  const signedIn = Boolean(session?.user);
  const { taskId, runId } = useParams();
  const location = useLocation();
  const task = usePublicTaskChangeStacks(taskId);
  const run = usePublicRunChangeStacks(runId);
  const stacks = nonEmpty(taskId) ? task : run;

  return (
    <div className="@container/pane flex h-dvh flex-col bg-surface">
      <div className="flex h-12 shrink-0 items-center justify-between border-border border-b-[0.5px] pr-4 pl-[max(1rem,var(--window-buttons-inset))]">
        <span className="inline-flex items-center gap-2 font-medium text-foreground text-sm">
          <Logo className="size-5" aria-hidden />
          {'Spotlight'}
        </span>

        {!signedIn && (
          <ButtonLink to="/login" state={{ from: location }} variant="outline">
            {t('pages.publicChangeStack.logIn')}
          </ButtonLink>
        )}
      </div>

      {loading(stacks) ? (
        <ChangeStackSkeleton known={[]} />
      ) : failed(stacks) ? (
        <PageNotice>
          <CouldNotLoad
            what={t('pages.publicChangeStack.loadErrorSubject')}
            retrying={stacks.isFetching}
            onRetry={() => void stacks.refetch()}
          />
        </PageNotice>
      ) : stacks.data ? (
        <PublicChangeStackPage
          stacks={stacks.data.stacks}
          catchingUp={catchingUp(stacks)}
          signedIn={signedIn}
        />
      ) : (
        <PageNotice>
          <p className="text-muted-foreground text-sm">
            {t('pages.publicChangeStack.notFound')}
          </p>
        </PageNotice>
      )}
    </div>
  );
}
