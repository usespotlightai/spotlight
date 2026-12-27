import { FieldTextarea } from '@/components/shared/form/FieldTextarea';
import { Button } from '@/components/ui/button';
import { useStoredState } from '@/hooks/useStoredState';
import { promptDraftKey } from '@/lib/agent-settings';
import { t } from '@/lib/i18n';

// Before the text, so that a draft that empties the prompt is one too.
const WRITTEN = '=';

type AgentPromptSettingProps = {
  agentId: string;
  prompt: string;
  onSave: (prompt: string, onSaved: () => void) => void;
};

/** Changes how the agent works for its whole team, so it has a button to save. */
export function AgentPromptSetting({
  agentId,
  prompt,
  onSave,
}: AgentPromptSettingProps) {
  const [stored, store] = useStoredState(promptDraftKey(agentId), '');
  const text = stored.startsWith(WRITTEN)
    ? stored.slice(WRITTEN.length)
    : prompt;
  const changed = text !== prompt;

  return (
    <div className="flex flex-col">
      <FieldTextarea
        aria-label={t('agents.agentSettings.prompt')}
        placeholder={t('agents.agentSettings.promptPlaceholder')}
        value={text}
        onChange={(event) =>
          store(
            event.target.value === prompt
              ? ''
              : `${WRITTEN}${event.target.value}`,
          )
        }
        className="max-h-none min-h-32 rounded-none border-0 bg-transparent px-4 py-3 leading-6"
      />
      {changed && (
        <div className="flex justify-end gap-2 px-4 pb-3">
          <Button variant="ghost" onClick={() => store('')}>
            {t('common.action.cancel')}
          </Button>
          <Button
            // The text stays with the person until it is saved.
            onClick={() => onSave(text.trim(), () => store(''))}
          >
            {t('agents.agentSettings.savePrompt')}
          </Button>
        </div>
      )}
    </div>
  );
}
