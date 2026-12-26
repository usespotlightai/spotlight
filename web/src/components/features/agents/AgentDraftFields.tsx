import { useId } from 'react';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { AgentLookPicker } from '@/components/features/agents/AgentLookPicker';
import { FieldInput } from '@/components/shared/form/FieldInput';
import {
  type AgentDraft,
  LONGEST_AGENT_NAME,
  nameTaken,
  sanitizeAgentName,
} from '@/lib/agent-draft';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export const FIELD_LABEL = 'font-medium text-foreground text-xs';

type AgentDraftFieldsProps = {
  draft: AgentDraft;
  takenNames: readonly string[];
  // As tall as the other fields of a sign-up screen.
  large?: boolean;
  onChange: (draft: AgentDraft) => void;
};

export function AgentDraftFields({
  draft,
  takenNames,
  large = false,
  onChange,
}: AgentDraftFieldsProps) {
  const id = useId();
  const taken = nameTaken(draft.name, takenNames);

  return (
    <div className="flex flex-col gap-4">
      <AgentAvatar
        look={draft.look}
        mood={draft.name === '' ? 'asleep' : 'idle'}
        className="mx-auto size-24"
      />

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className={FIELD_LABEL}>
          {t('agents.agentDraftFields.name')}
        </label>
        <FieldInput
          id={`${id}-name`}
          name="agentName"
          required
          autoFocus
          autoComplete="off"
          spellCheck={false}
          maxLength={LONGEST_AGENT_NAME}
          placeholder={'Juno'}
          value={draft.name}
          aria-invalid={taken || undefined}
          aria-describedby={taken ? `${id}-taken` : undefined}
          onChange={(event) =>
            onChange({ ...draft, name: sanitizeAgentName(event.target.value) })
          }
          className={cn(large && 'h-9 bg-card')}
        />
        {taken && (
          <p
            id={`${id}-taken`}
            role="alert"
            className="text-destructive text-xs"
          >
            {t('agents.agentDraftFields.taken', { name: draft.name })}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <p className={FIELD_LABEL}>{t('agents.agentDraftFields.look')}</p>
        <AgentLookPicker
          id={id}
          look={draft.look}
          onChange={(look) => onChange({ ...draft, look })}
        />
      </div>
    </div>
  );
}
