import { AuthoredText } from '@/components/features/stations/config/AuthoredText';
import { TabSection } from '@/components/features/stations/TabSection';
import { ExpandableText } from '@/components/shared/ExpandableText';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type PromptSectionProps = {
  stationId: string;
  prompt: string | null | undefined;
};

export function PromptSection({ stationId, prompt }: PromptSectionProps) {
  return (
    <TabSection title={t('stations.promptSection.title')}>
      {nonEmpty(prompt) ? (
        <AuthoredText>
          <ExpandableText
            what={t('stations.promptSection.expandableName')}
            size="tall"
          >
            <MarkdownEditor
              key={stationId}
              initialValue={prompt}
              readOnly
              ariaLabel={t('stations.promptSection.editorLabel')}
              placeholder=""
              className="border-0 bg-transparent p-0"
            />
          </ExpandableText>
        </AuthoredText>
      ) : (
        <p className="text-muted-foreground text-sm">
          {t('stations.promptSection.empty')}
        </p>
      )}
    </TabSection>
  );
}
