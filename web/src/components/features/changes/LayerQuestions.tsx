import { LayerQuestionThread } from '@/components/features/changes/LayerQuestionThread';
import type { ChangeStack, CitedPlace, StackLayer } from '@/lib/change-stack';
import { t } from '@/lib/i18n';

type LayerQuestionsProps = {
  stack: ChangeStack;
  layer: StackLayer;
  onReveal: (place: CitedPlace) => void;
};

export function LayerQuestions({
  stack,
  layer,
  onReveal,
}: LayerQuestionsProps) {
  if (layer.questions.length === 0) {
    return null;
  }

  return (
    <section
      aria-label={t('changes.layerQuestions.title')}
      className="flex flex-col gap-3"
    >
      <h3 className="font-medium text-foreground text-sm">
        {t('changes.layerQuestions.title')}
      </h3>

      {layer.questions.map((question) => (
        <LayerQuestionThread
          // A new draft may ask another question in this place: what was typed for the old one goes with it.
          key={`${question.id} ${question.question}`}
          stack={stack}
          question={question}
          onReveal={onReveal}
        />
      ))}
    </section>
  );
}
