import type { SubmitEvent } from 'react';

import { AgentDraftFields } from '@/components/features/agents/AgentDraftFields';
import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { Button } from '@/components/ui/button';
import { type AgentDraft, nameReserved } from '@/lib/agent-draft';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type NameAgentStepProps = {
  draft: AgentDraft;
  /** Why the agent could not be created, once its workspace exists. */
  problem?: string;
  pending?: boolean;
  onChange: (draft: AgentDraft) => void;
  /** Absent once there is nothing left to go back to. */
  onBack?: () => void;
  onContinue: () => void;
};

export function NameAgentStep({
  draft,
  problem,
  pending = false,
  onChange,
  onBack,
  onContinue,
}: NameAgentStepProps) {
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    onContinue();
  };

  return (
    <AuthScreen logo={false} className="w-72 py-16">
      <AuthTitle title={t('onboarding.nameAgentStep.title')} large>
        {t('onboarding.nameAgentStep.description')}
      </AuthTitle>

      <form onSubmit={submit} className="flex flex-col gap-6">
        <AgentDraftFields
          draft={draft}
          takenNames={[]}
          creating={pending}
          large
          onChange={onChange}
        />

        <div className="flex flex-col items-center gap-2">
          {nonEmpty(problem) && (
            <p role="alert" className="text-center text-destructive text-sm">
              {problem}
            </p>
          )}

          <Button
            type="submit"
            size="lg"
            disabled={draft.name === '' || nameReserved(draft.name) || pending}
          >
            {onBack
              ? t('pages.createWorkspace.continue')
              : pending
                ? t('agents.newAgentDialog.pending')
                : t('agents.newAgentDialog.confirm')}
          </Button>

          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="text-muted-foreground text-sm outline-none transition-opacity hover:opacity-70 focus-visible:underline"
            >
              {t('pages.createWorkspace.back')}
            </button>
          )}
        </div>
      </form>
    </AuthScreen>
  );
}
