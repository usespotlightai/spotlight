import { Check, ChevronDown } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useParams } from 'react-router';

import { InstallGitHubLink } from '@/components/features/onboarding/InstallGitHubLink';
import { ModelKeyForm } from '@/components/features/onboarding/ModelKeyForm';
import { RunnerChoice } from '@/components/features/onboarding/RunnerChoice';
import {
  SetupAbout,
  type SetupAboutProps,
} from '@/components/features/onboarding/SetupAbout';
import { SetupSkillCommand } from '@/components/features/onboarding/SetupSkillCommand';
import { SetupStepsSkeleton } from '@/components/features/onboarding/SetupStepsSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { ButtonLink } from '@/components/ui/button-link';
import { useCustomSettingsPages } from '@/hooks/api/useCustomSettingsPages';
import { useGitHub } from '@/hooks/api/useGitHub';
import { useOnboarding } from '@/hooks/api/useOnboarding';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { usePlatformPool } from '@/hooks/usePlatformPool';
import type { SetupStepResponseDto } from '@/lib/api/types.gen';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { isAdmin } from '@/lib/role';
import { runnersPath } from '@/lib/runner';
import { cn } from '@/lib/utils';

type SetupStepsProps = {
  teamId: string;
  body: string;
  about: SetupAboutProps | undefined;
  resolved: boolean;
};

type StepProps = {
  step: SetupStepResponseDto;
  action: ReactNode;
  disabled: boolean;
};

function Step({ step, action, disabled }: StepProps) {
  const [expanded, setExpanded] = useState(false);

  const revisable = step.done && Boolean(action);
  const showAction = !step.done || expanded;

  const [clipped, setClipped] = useState(!showAction);
  if (!showAction && !clipped) {
    setClipped(true);
  }

  const heading = (
    <div>
      <p className="font-medium text-foreground text-sm leading-6">
        {step.title}
      </p>
      <p className="text-muted-foreground text-sm leading-6">
        {step.description}
      </p>
    </div>
  );

  return (
    <li className="flex items-start gap-3">
      <span className="sr-only">
        {step.done
          ? t('onboarding.setupSteps.done')
          : t('onboarding.setupSteps.notDone')}
      </span>
      <span
        aria-hidden
        className={
          step.done
            ? 'mt-1 flex size-4 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white dark:bg-emerald-500'
            : 'mt-1 size-4 shrink-0 rounded-full border border-muted-foreground/40'
        }
      >
        {step.done && <Check className="size-3" />}
      </span>

      <div className="flex min-w-0 flex-1 flex-col items-start">
        {revisable ? (
          <button
            type="button"
            onClick={() => setExpanded((open) => !open)}
            aria-expanded={expanded}
            className="flex w-full items-start justify-between gap-2 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring/50 focus-visible:outline-offset-4"
          >
            {heading}
            <ChevronDown
              className={cn(
                'mt-1.5 size-3.5 shrink-0 text-muted-foreground transition-transform duration-200',
                expanded && 'rotate-180',
              )}
              aria-hidden
            />
          </button>
        ) : (
          heading
        )}

        {Boolean(action) && (
          <div
            className={cn(
              'grid w-full transition-all duration-200 ease-out',
              showAction
                ? 'grid-rows-[1fr] opacity-100'
                : 'grid-rows-[0fr] opacity-0',
            )}
            onTransitionEnd={() => {
              if (showAction) {
                setClipped(false);
              }
            }}
          >
            <div
              className={cn('min-h-0 min-w-0', clipped && 'overflow-hidden')}
            >
              <div
                className={cn('pt-4', disabled && 'opacity-50')}
                inert={disabled || !showAction}
              >
                {action}
              </div>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

// The steps that a person can still take once the task is resolved. The workspace can turn the platform pool on later, and then it needs a key.
const staysOpen = (step: SetupStepResponseDto): boolean =>
  step.key === 'configuration' || (step.key === 'model-key' && !step.done);

export function SetupSteps({ teamId, body, about, resolved }: SetupStepsProps) {
  const { slug } = useParams();
  const query = useOnboarding(teamId);
  const onboarding = query.data;
  const github = useGitHub(slug);
  const pages = useCustomSettingsPages();
  const platformPool = usePlatformPool(slug);
  const { data: workspace } = useWorkspace(slug);

  if (nonEmpty(slug) && (loading(query) || loading(github) || loading(pages))) {
    return <SetupStepsSkeleton about={about} />;
  }

  if (nonEmpty(slug) && failed(query)) {
    return (
      <div className="flex flex-col gap-6">
        {about && (
          <SetupAbout title={about.title} description={about.description} />
        )}

        <CouldNotLoad
          what={t('onboarding.setupSteps.loadErrorSubject')}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
          className="items-start"
        />
      </div>
    );
  }

  if (!onboarding || !nonEmpty(slug)) {
    return (
      <p className="whitespace-pre-wrap text-muted-foreground text-sm leading-6">
        {body}
      </p>
    );
  }

  const goAndDoIt = (step: SetupStepResponseDto): ReactNode => {
    if (step.key === 'github') {
      return <InstallGitHubLink slug={slug} teamId={teamId} />;
    }

    if (step.key === 'configuration') {
      return <SetupSkillCommand origin={window.location.origin} />;
    }

    if (step.key === 'model-key') {
      // A member can do nothing about a key that is there already.
      return step.done && !(workspace && isAdmin(workspace.role)) ? null : (
        <ModelKeyForm slug={slug} />
      );
    }

    if (platformPool) {
      return <RunnerChoice slug={slug} platformPool={platformPool} />;
    }

    return (
      <ButtonLink to={runnersPath(slug)} variant="outline">
        {t('onboarding.setupSteps.goToRunners')}
      </ButtonLink>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      {about && (
        <SetupAbout title={about.title} description={about.description} />
      )}

      <ul className="flex flex-col gap-5">
        {onboarding.steps.map((step) => (
          <Step
            key={step.key}
            step={step}
            action={goAndDoIt(step)}
            disabled={resolved && !staysOpen(step)}
          />
        ))}
      </ul>
    </div>
  );
}
