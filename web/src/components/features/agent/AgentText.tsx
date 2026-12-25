import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { useRevealedText } from '@/hooks/useRevealedText';
import { t } from '@/lib/i18n';

export function AgentText({ text }: { text: string }) {
  const shown = useRevealedText(text);

  return (
    <MarkdownEditor
      readOnly
      initialValue={shown}
      placeholder={''}
      ariaLabel={t('agent.agentText.agentMessage')}
      className="border-none bg-transparent p-0"
    />
  );
}
