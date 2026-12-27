import { type SubmitEvent, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { NameAgentStep } from '@/components/features/onboarding/NameAgentStep';
import { WorkspaceFields } from '@/components/features/onboarding/WorkspaceFields';
import { FieldInput } from '@/components/shared/form/FieldInput';
import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { SignupSurveyFields } from '@/components/shell/auth/SignupSurveyFields';
import { Button } from '@/components/ui/button';
import { useAddAgent } from '@/hooks/api/useAddAgent';
import { useCreateWorkspace } from '@/hooks/api/useCreateWorkspace';
import { useSession } from '@/hooks/api/useSession';
import { useSignOut } from '@/hooks/api/useSignOut';
import { newAgentDraft } from '@/lib/agent-draft';
import type { CreatedWorkspaceResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { inboxPath } from '@/lib/inbox';
import { markCreatedHere } from '@/lib/setup-status';
import type { JobFunction } from '@/lib/signup-survey';
import { sanitizeSlug, slugify } from '@/lib/slug';

type Step = 'workspace' | 'team' | 'agent' | 'about';

const PREVIOUS: Record<Exclude<Step, 'workspace'>, Step> = {
  team: 'workspace',
  agent: 'team',
  about: 'agent',
};

const TITLES: Record<
  Exclude<Step, 'agent'>,
  { title: string; description: string }
> = {
  workspace: {
    title: t('pages.createWorkspace.workspaceTitle'),
    description: t('pages.createWorkspace.workspaceDescription'),
  },
  team: {
    title: t('pages.createWorkspace.teamTitle'),
    description: t('pages.createWorkspace.teamDescription'),
  },
  about: {
    title: t('pages.createWorkspace.aboutTitle'),
    description: t('pages.createWorkspace.aboutDescription'),
  },
};

export function CreateWorkspace() {
  const teamId = useId();
  const { data: session } = useSession();
  const signOut = useSignOut();
  const navigate = useNavigate();
  const createWorkspace = useCreateWorkspace();
  const addAgent = useAddAgent();
  const creating = createWorkspace.isPending || addAgent.isPending;

  const [step, setStep] = useState<Step>('workspace');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [teamName, setTeamName] = useState('');
  const [agent, setAgent] = useState(() => newAgentDraft([]));
  // Set once the workspace exists, so that a failed agent is all that is
  // tried again.
  const [created, setCreated] = useState<CreatedWorkspaceResponseDto | null>(
    null,
  );
  const [jobFunction, setJobFunction] = useState<JobFunction | null>(null);
  const [referralSource, setReferralSource] = useState('');
  const slugTakenOver = useRef(false);

  const onNameChange = (next: string) => {
    setName(next);
    if (!slugTakenOver.current) {
      setSlug(slugify(next));
    }
  };

  const onSlugChange = (typed: string) => {
    const next = sanitizeSlug(typed);
    setSlug(next);
    slugTakenOver.current = next !== '';
  };

  const createAgent = (workspace: CreatedWorkspaceResponseDto) => {
    const finish = () => {
      markCreatedHere(workspace.slug);
      void navigate(inboxPath(workspace.slug), { replace: true });
    };
    const team = workspace.teams.at(0);

    if (!team) {
      finish();
      return;
    }

    addAgent.mutate(
      { teamId: team.id, draft: agent },
      { onSuccess: finish, onError: () => setStep('agent') },
    );
  };

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (step === 'workspace') {
      setStep('team');
      return;
    }

    if (step === 'team') {
      setStep('agent');
      return;
    }

    if (!jobFunction) {
      return;
    }

    createWorkspace.mutate(
      {
        name: name.trim(),
        slug: slugify(slug),
        teamName: teamName.trim(),
        survey: { jobFunction, referralSource: referralSource.trim() || null },
      },
      {
        onSuccess: (workspace) => {
          setCreated(workspace);
          createAgent(workspace);
        },
      },
    );
  };

  const namedWorkspace = name.trim() !== '' && slugify(slug) !== '';
  const canSubmit = {
    workspace: namedWorkspace,
    team: teamName.trim() !== '',
    agent: true,
    about: jobFunction !== null && !creating,
  }[step];

  return (
    <>
      <header className="absolute inset-x-0 top-0 flex items-start justify-between gap-4 p-4">
        <button
          type="button"
          onClick={() => signOut.mutate()}
          disabled={signOut.isPending}
          className="text-foreground text-sm outline-none transition-opacity hover:opacity-70 disabled:opacity-60"
        >
          {signOut.isPending
            ? t('pages.createWorkspace.logOutPending')
            : t('pages.createWorkspace.logOut')}
        </button>

        <p className="text-right text-sm leading-5">
          <span className="block text-muted-foreground">
            {t('pages.createWorkspace.loggedInAs')}
          </span>
          <span className="font-[450] text-foreground">
            {session?.user.email}
          </span>
        </p>
      </header>

      {step === 'agent' ? (
        <NameAgentStep
          draft={agent}
          problem={addAgent.error?.message}
          pending={addAgent.isPending}
          onChange={(next) => {
            addAgent.reset();
            setAgent(next);
          }}
          onBack={created ? undefined : () => setStep(PREVIOUS.agent)}
          onContinue={() => (created ? createAgent(created) : setStep('about'))}
        />
      ) : (
        <AuthScreen logo={false} className="w-72">
          <AuthTitle title={TITLES[step].title} large>
            {TITLES[step].description}
          </AuthTitle>

          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              {step === 'workspace' && (
                <WorkspaceFields
                  name={name}
                  slug={slug}
                  onNameChange={onNameChange}
                  onSlugChange={onSlugChange}
                />
              )}
              {step === 'team' && (
                <>
                  <label htmlFor={teamId} className="sr-only">
                    {t('pages.createWorkspace.teamNameLabel')}
                  </label>
                  <FieldInput
                    id={teamId}
                    name="teamName"
                    type="text"
                    required
                    autoFocus
                    autoComplete="off"
                    placeholder={t('pages.createWorkspace.teamNamePlaceholder')}
                    value={teamName}
                    onChange={(event) => setTeamName(event.target.value)}
                    className="h-9 bg-card"
                  />
                </>
              )}
              {step === 'about' && (
                <SignupSurveyFields
                  jobFunction={jobFunction}
                  referralSource={referralSource}
                  onJobFunctionChange={setJobFunction}
                  onReferralSourceChange={setReferralSource}
                />
              )}
            </div>

            <div className="flex flex-col items-center gap-2">
              <Button type="submit" size="lg" disabled={!canSubmit}>
                {step !== 'about'
                  ? t('pages.createWorkspace.continue')
                  : creating
                    ? t('pages.createWorkspace.createPending')
                    : t('pages.createWorkspace.create')}
              </Button>

              {step !== 'workspace' && (
                <button
                  type="button"
                  onClick={() => setStep(PREVIOUS[step])}
                  disabled={creating}
                  className="text-muted-foreground text-sm outline-none transition-opacity hover:opacity-70 disabled:opacity-60"
                >
                  {t('pages.createWorkspace.back')}
                </button>
              )}
            </div>
          </form>
        </AuthScreen>
      )}
    </>
  );
}
