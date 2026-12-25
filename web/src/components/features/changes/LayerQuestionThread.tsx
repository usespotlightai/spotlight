import { CircleDashed } from 'lucide-react';

import { CitedPlaces } from '@/components/features/changes/CitedPlaces';
import { QuestionAnswerForm } from '@/components/features/changes/QuestionAnswerForm';
import { QuestionVerdict } from '@/components/features/changes/QuestionVerdict';
import { SignInToAnswer } from '@/components/features/changes/SignInToAnswer';
import { ReviewerAvatar } from '@/components/features/review/ReviewerAvatar';
import { ThreadEntry } from '@/components/features/review/ThreadEntry';
import { SpotlightAvatar } from '@/components/shared/avatar/SpotlightAvatar';
import { Tag } from '@/components/shared/Tag';
import { useMe } from '@/hooks/useMe';
import {
  type ChangeStack,
  type CitedPlace,
  citedBy,
  type LayerQuestion,
  type QuestionAnswer,
} from '@/lib/change-stack';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { YOU } from '@/lib/person';
import { useStackVisitor } from '@/lib/review-context';

type LayerQuestionThreadProps = {
  stack: ChangeStack;
  question: LayerQuestion;
  onReveal: (place: CitedPlace) => void;
};

function GradeOf({ answer }: { answer: QuestionAnswer }) {
  if (answer.verdict) {
    return <QuestionVerdict verdict={answer.verdict} />;
  }

  return answer.grading === 'pending' ? (
    <Tag
      lead={<CircleDashed aria-hidden className="size-3 animate-spin" />}
      size="compact"
    >
      {t('changes.layerQuestionThread.grading')}
    </Tag>
  ) : (
    <Tag size="compact">{t('changes.layerQuestionThread.notGraded')}</Tag>
  );
}

export function LayerQuestionThread({
  stack,
  question,
  onReveal,
}: LayerQuestionThreadProps) {
  const visitor = useStackVisitor();
  const me = useMe();
  const { answered } = question;
  const current = answered && !answered.outdated ? answered : null;

  return (
    <section
      aria-label={t('changes.layerQuestionThread.questionText', {
        question: question.question,
      })}
      className="flex flex-col gap-3 rounded-lg border-[0.5px] border-border bg-card p-3 font-sans shadow-xs"
    >
      <ol className="flex flex-col">
        <ThreadEntry
          avatar={<SpotlightAvatar />}
          author="Spotlight"
          meta={
            <Tag size="compact">
              {t('changes.layerQuestionThread.question')}
            </Tag>
          }
        >
          <p className="whitespace-pre-wrap break-words text-foreground text-sm leading-5">
            {question.question}
          </p>
        </ThreadEntry>

        {answered && (
          <ThreadEntry
            first={false}
            avatar={<ReviewerAvatar />}
            author={(me ?? YOU).name}
          >
            {nonEmpty(answered.reply) ? (
              <p className="whitespace-pre-wrap break-words text-foreground text-sm leading-5">
                {answered.reply}
              </p>
            ) : (
              <p className="text-muted-foreground text-sm leading-5">
                {t('changes.layerQuestionThread.iDontKnow')}
              </p>
            )}
          </ThreadEntry>
        )}

        {answered?.outdated === true && (
          <ThreadEntry
            first={false}
            avatar={<SpotlightAvatar />}
            author="Spotlight"
            meta={
              <Tag size="compact">
                {t('changes.layerQuestionThread.changed')}
              </Tag>
            }
          >
            <p className="text-muted-foreground text-sm leading-5">
              {t('changes.layerQuestionThread.theCodeChangedAfterYou')}
            </p>
          </ThreadEntry>
        )}

        {current && (
          <ThreadEntry
            first={false}
            avatar={<SpotlightAvatar />}
            author="Spotlight"
            meta={<GradeOf answer={current} />}
          >
            {current.grading === 'pending' && (
              <p
                role="status"
                className="text-muted-foreground text-sm leading-5"
              >
                {t('changes.layerQuestionThread.gradingYourAnswer')}
              </p>
            )}
            {current.grading === 'failed' && (
              <p className="text-muted-foreground text-sm leading-5">
                {t(
                  'changes.layerQuestionThread.spotlightCouldntGradeYourAnswer',
                )}
              </p>
            )}
            {nonEmpty(current.feedback) && (
              <p className="whitespace-pre-wrap break-words text-foreground text-sm leading-5">
                {current.feedback}
              </p>
            )}
            <p className="whitespace-pre-wrap break-words text-muted-foreground text-sm leading-5">
              {t('changes.layerQuestionThread.expectedAnswerExpected', {
                expected: current.expected ?? '',
              })}
            </p>
            <CitedPlaces
              places={citedBy(stack, question)}
              onReveal={onReveal}
            />
          </ThreadEntry>
        )}
      </ol>

      {visitor ? (
        <SignInToAnswer signedIn={visitor.signedIn} />
      ) : (
        !current && <QuestionAnswerForm stack={stack} question={question} />
      )}
    </section>
  );
}
