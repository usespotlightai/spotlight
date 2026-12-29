import { useState } from 'react';
import { Link } from 'react-router';

import { ReplyBox } from '@/components/features/review/ReplyBox';
import { ThreadEntry } from '@/components/features/review/ThreadEntry';
import { PersonAvatar } from '@/components/shared/avatar/PersonAvatar';
import { SpotlightAvatar } from '@/components/shared/avatar/SpotlightAvatar';
import { Tag } from '@/components/shared/Tag';
import type { Decision } from '@/lib/decision';
import type { Disputing } from '@/lib/decisions-context';
import { t } from '@/lib/i18n';
import { disputeText, useKeptTexts } from '@/lib/kept-texts';
import { nonEmpty } from '@/lib/non-empty';
import { since } from '@/lib/since';

type DecisionThreadProps = {
  decision: Decision;
  path: string;
  reasoningAt: string | null;
  disputing: Disputing;
};

export function DecisionThread({
  decision,
  path,
  reasoningAt,
  disputing,
}: DecisionThreadProps) {
  const kept = useKeptTexts();
  const keepAs = disputeText(decision.id, path);
  const [replying, setReplying] = useState(() => kept?.has(keepAs) ?? false);
  const disputes = decision.disputes.filter((each) => each.path === path);

  return (
    <section
      aria-label={t('decisions.decisionThread.label', {
        title: decision.title,
      })}
      className="flex flex-col gap-3 rounded-lg border-[0.5px] border-border bg-card p-3 font-sans shadow-xs"
    >
      <ol className="flex flex-col">
        <ThreadEntry
          avatar={<SpotlightAvatar />}
          author="Spotlight"
          meta={
            <Tag size="compact">{t('decisions.decisionThread.decision')}</Tag>
          }
        >
          <p className="font-medium text-foreground text-sm leading-5">
            {decision.title}
          </p>
          <p className="whitespace-pre-wrap break-words text-foreground text-sm leading-5">
            {decision.why}
          </p>

          {nonEmpty(reasoningAt) && (
            <Link
              to={reasoningAt}
              target="_blank"
              rel="noreferrer"
              className="relative self-start text-muted-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-2.5 text-sm leading-5 underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:underline"
            >
              {t('decisions.decisionThread.reasoningSteps')}
            </Link>
          )}
        </ThreadEntry>

        {disputes.map((each) => {
          const author =
            each.byName ?? t('decisions.decisionThread.unnamedReviewer');

          return (
            <ThreadEntry
              key={each.id}
              first={false}
              avatar={<PersonAvatar person={{ name: author, image: null }} />}
              author={author}
              meta={<span className="text-faint">{since(each.at)}</span>}
            >
              <p
                data-slot="dispute"
                className="whitespace-pre-wrap break-words text-foreground text-sm leading-5"
              >
                {each.reason}
              </p>
            </ThreadEntry>
          );
        })}
      </ol>

      <ReplyBox
        label={t('decisions.decisionThread.replyTo', {
          title: decision.title,
        })}
        keepAs={keepAs}
        open={replying}
        onOpenChange={setReplying}
        pending={disputing.pending}
        onSubmit={(reason) =>
          void disputing
            .dispute(decision.id, path, reason)
            .then(() => {
              kept?.delete(keepAs);
              setReplying(false);
            })
            .catch(() => undefined)
        }
      />
    </section>
  );
}
