import { ReviewerAvatar } from '@/components/features/review/ReviewerAvatar';
import { Composer } from '@/components/shared/form/Composer';
import { Button } from '@/components/ui/button';
import { useAnswerStackQuestion } from '@/hooks/api/useAnswerStackQuestion';
import type { ChangeStack, LayerQuestion } from '@/lib/change-stack';
import { t } from '@/lib/i18n';
import { answerText } from '@/lib/kept-texts';
import { nonEmpty } from '@/lib/non-empty';
import { useStackTeam } from '@/lib/review-context';

type QuestionAnswerFormProps = {
  stack: ChangeStack;
  question: LayerQuestion;
};

const MAX_REPLY = 4_000;

export function QuestionAnswerForm({
  stack,
  question,
}: QuestionAnswerFormProps) {
  const teamId = useStackTeam();
  const answering = useAnswerStackQuestion();
  const { answered } = question;

  const answer = (reply: string | null) => {
    if (nonEmpty(teamId)) {
      answering.mutate({
        teamId,
        stackId: stack.id,
        questionId: question.id,
        asked: question.question,
        reply,
      });
    }
  };

  return (
    <>
      <Composer
        key={answered ? 'again' : 'first'}
        label={t('changes.questionAnswerForm.label', {
          question: question.question,
        })}
        placeholder={t('changes.questionAnswerForm.placeholder')}
        initial={answered?.reply ?? ''}
        keepAs={answerText(stack.repository, question.question)}
        submitLabel={t('changes.questionAnswerForm.check')}
        max={MAX_REPLY}
        avatar={<ReviewerAvatar />}
        autoFocus={false}
        pending={answering.isPending}
        onSubmit={answer}
        aside={
          <Button
            type="button"
            variant="ghost"
            disabled={answering.isPending}
            onClick={() => answer(null)}
          >
            {t('changes.questionAnswerForm.dontKnow')}
          </Button>
        }
      />

      {answering.isError && (
        <p role="alert" className="text-destructive text-xs leading-5">
          {t('changes.questionAnswerForm.saveError')}
        </p>
      )}
    </>
  );
}
