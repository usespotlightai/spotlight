import { Fragment, type ReactNode } from 'react';
import { useParams } from 'react-router';

import { InstallGitHubLink } from '@/components/features/onboarding/InstallGitHubLink';
import { MeetAgentStep } from '@/components/features/onboarding/MeetAgentStep';
import { ModelKeyForm } from '@/components/features/onboarding/ModelKeyForm';
import { RunnerChoice } from '@/components/features/onboarding/RunnerChoice';
import {
  SetupAbout,
  type SetupAboutProps,
} from '@/components/features/onboarding/SetupAbout';
import { SetupSkillCommand } from '@/components/features/onboarding/SetupSkillCommand';
import { SetupStep } from '@/components/features/onboarding/SetupStep';
import { SetupStepsSkeleton } from '@/components/features/onboarding/SetupStepsSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { ButtonLink } from '@/components/ui/button-link';
import { useAgentsOfTeam } from '@/hooks/api/useAgents';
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

type SetupStepsProps = {
  teamId: string;
  body: string;
  about: SetupAboutProps | undefined;
  resolved: boolean;
};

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
  const agent = useAgentsOfTeam(slug, teamId).at(0);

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

  const hostStep = onboarding.steps.find(({ key }) => key === 'harness');
  const hostConnected = hostStep?.done === true;
  // The agent answers with a model, so the key comes before it. A missing key does not lock it: a host may bring its own sign-in.
  const meetAfter =
    onboarding.steps.find(({ key }) => key === 'model-key') ?? hostStep;

  return (
    <div className="flex flex-col gap-6">
      {about && (
        <SetupAbout title={about.title} description={about.description} />
      )}

      <ul className="flex flex-col gap-5">
        {onboarding.steps.map((step) => (
          <Fragment key={step.key}>
            <SetupStep
              title={step.title}
              description={step.description}
              done={step.done}
              action={goAndDoIt(step)}
              disabled={resolved && !staysOpen(step)}
            />

            {step === meetAfter && agent && (
              <MeetAgentStep
                slug={slug}
                teamId={teamId}
                agent={agent}
                hostConnected={hostConnected}
              />
            )}
          </Fragment>
        ))}
      </ul>
    </div>
  );
}
