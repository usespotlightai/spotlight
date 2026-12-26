import { type SubmitEvent, useState } from 'react';

import { AgentDraftFields } from '@/components/features/agents/AgentDraftFields';
import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { Button } from '@/components/ui/button';
import { type AgentDraft, newAgentDraft } from '@/lib/agent-draft';
import { t } from '@/lib/i18n';

type NameAgentStepProps = {
  onBack: () => void;
  onContinue: (draft: AgentDraft) => void;
};

export function NameAgentStep({ onBack, onContinue }: NameAgentStepProps) {
  const [draft, setDraft] = useState(() => newAgentDraft([]));

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    onContinue(draft);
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
          large
          onChange={setDraft}
        />

        <div className="flex flex-col items-center gap-2">
          <Button type="submit" size="lg" disabled={draft.name === ''}>
            {t('pages.createWorkspace.continue')}
          </Button>
          <button
            type="button"
            onClick={onBack}
            className="text-muted-foreground text-sm outline-none transition-opacity hover:opacity-70 focus-visible:underline"
          >
            {t('pages.createWorkspace.back')}
          </button>
        </div>
      </form>
    </AuthScreen>
  );
}
