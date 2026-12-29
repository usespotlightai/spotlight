import type { ReactNode } from 'react';

import {
  ChangeStackNotice,
  type StackNoticeBack,
} from '@/components/features/changes/ChangeStackNotice';
import { ChangeStackView } from '@/components/features/changes/ChangeStackView';
import { NewerStackNotice } from '@/components/features/changes/NewerStackNotice';
import { StackPushOrigin } from '@/components/features/changes/StackPushOrigin';
import { StackRepositoryPills } from '@/components/features/changes/StackRepositoryPills';
import { DecisionsProvider } from '@/components/features/decisions/DecisionsProvider';
import { ReviewProvider } from '@/components/features/review/ReviewProvider';
import { SubmitReviewButton } from '@/components/features/review/SubmitReviewButton';
import {
  type BreadcrumbSegment,
  Breadcrumbs,
} from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { useStackInView } from '@/hooks/useStackInView';
import type { ChangeStack } from '@/lib/change-stack';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import type { CodeReview } from '@/lib/review';
import { StackVisitorContext } from '@/lib/review-context';

type StackInView = ReturnType<typeof useStackInView>;

type ChangeStackLayoutProps = {
  view: StackInView;
  title: ReactNode;
  actions: ReactNode;
  back: StackNoticeBack | null;
};

function ChangeStackLayout({
  view: { current, stack, newer, layerId, visit, pick, switchTo, showNewer },
  title,
  actions,
  back,
}: ChangeStackLayoutProps) {
  const ready = stack?.state === 'ready' ? stack : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title={title}
        trailing={
          stack && (
            <>
              {ready && <StackPushOrigin stack={ready} />}
              <StackRepositoryPills
                stacks={current}
                stack={stack}
                onChange={switchTo}
                className="hidden shrink grow justify-end-safe pr-2 @4xl/pane:flex"
              />
            </>
          )
        }
        actions={actions}
      />

      {stack !== null && (
        <StackRepositoryPills
          stacks={current}
          stack={stack}
          onChange={switchTo}
          className="border-border border-b-[0.5px] @md/pane:px-4 @4xl/pane:hidden"
        />
      )}

      {newer !== null && <NewerStackNotice newer={newer} onShow={showNewer} />}

      {ready !== null ? (
        <ChangeStackView
          stack={ready}
          layerId={layerId}
          visit={visit}
          onPick={pick}
        />
      ) : (
        <ChangeStackNotice stack={stack} back={back} />
      )}
    </div>
  );
}

type ChangeStackPageProps = {
  slug: string;
  teamId: string;
  taskId: string | null | undefined;
  stacks: readonly ChangeStack[];
  catchingUp: boolean;
  review: CodeReview | undefined;
  trail: readonly BreadcrumbSegment[];
  back: StackNoticeBack;
};

export function ChangeStackPage({
  slug,
  teamId,
  taskId,
  stacks,
  catchingUp,
  review,
  trail,
  back,
}: ChangeStackPageProps) {
  const view = useStackInView(stacks, { teamId, catchingUp });

  return (
    <ReviewProvider
      teamId={teamId}
      taskId={taskId}
      repository={view.stack?.repository ?? null}
      changeStack={view.stack?.id ?? null}
      alone={view.current.length <= 1}
      review={review}
    >
      <DecisionsProvider slug={slug} teamId={teamId} taskId={taskId}>
        <ChangeStackLayout
          view={view}
          title={<Breadcrumbs segments={trail} />}
          actions={
            nonEmpty(taskId) ? (
              <SubmitReviewButton
                ready={view.stack?.state === 'ready'}
                newer={view.newer !== null}
              />
            ) : undefined
          }
          back={back}
        />
      </DecisionsProvider>
    </ReviewProvider>
  );
}

type PublicChangeStackPageProps = {
  stacks: readonly ChangeStack[];
  catchingUp: boolean;
  signedIn: boolean;
};

export function PublicChangeStackPage({
  stacks,
  catchingUp,
  signedIn,
}: PublicChangeStackPageProps) {
  const view = useStackInView(stacks, { catchingUp });

  return (
    <StackVisitorContext value={{ signedIn }}>
      <ChangeStackLayout
        view={view}
        title={t('changes.changeStackPage.title')}
        actions={undefined}
        back={null}
      />
    </StackVisitorContext>
  );
}
