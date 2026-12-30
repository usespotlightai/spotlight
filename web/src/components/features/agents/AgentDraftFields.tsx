import { useId } from 'react';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { AgentLookPicker } from '@/components/features/agents/AgentLookPicker';
import { FieldInput } from '@/components/shared/form/FieldInput';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import {
  type AgentDraft,
  LONGEST_AGENT_NAME,
  nameReserved,
  nameTaken,
  sanitizeAgentName,
} from '@/lib/agent-draft';
import { draftStage } from '@/lib/agent-draft-avatar';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export const FIELD_LABEL = 'font-medium text-foreground text-xs';

// How long nobody types before the agent has its name.
const NAME_SETTLES_MS = 1000;

type AgentDraftFieldsProps = {
  draft: AgentDraft;
  takenNames: readonly string[];
  // The agent is on its way.
  creating?: boolean;
  // As tall as the other fields of a sign-up screen.
  large?: boolean;
  onChange: (draft: AgentDraft) => void;
};

export function AgentDraftFields({
  draft,
  takenNames,
  creating = false,
  large = false,
  onChange,
}: AgentDraftFieldsProps) {
  const id = useId();
  const settledName = useDebouncedValue(draft.name, NAME_SETTLES_MS);
  const refused = nameReserved(draft.name)
    ? t('agents.agentDraftFields.reserved', { name: draft.name })
    : nameTaken(draft.name, takenNames)
      ? t('agents.agentDraftFields.taken', { name: draft.name })
      : null;

  return (
    <div className="flex flex-col gap-4">
      <AgentAvatar
        look={draft.look}
        attentive
        stage={draftStage({
          name: draft.name,
          settledName,
          refused: refused !== null,
          creating,
        })}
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
          aria-invalid={refused !== null || undefined}
          aria-describedby={refused === null ? undefined : `${id}-refused`}
          onChange={(event) =>
            onChange({ ...draft, name: sanitizeAgentName(event.target.value) })
          }
          className={cn(large && 'h-9 bg-card')}
        />
        {refused !== null && (
          <p
            id={`${id}-refused`}
            role="alert"
            className="text-destructive text-xs"
          >
            {refused}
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
