import { Link } from 'react-router';

import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { t } from '@/lib/i18n';
import {
  checkOf,
  type Correction,
  correctedOn,
  placeOf,
  sourceOf,
} from '@/lib/maintenance';
import { nonEmpty } from '@/lib/non-empty';
import { taskPath } from '@/lib/task';

type CorrectionListProps = {
  slug: string;
  teamId: string;
  corrections: readonly Correction[];
};

export function CorrectionList({
  slug,
  teamId,
  corrections,
}: CorrectionListProps) {
  return (
    <section
      aria-labelledby="pattern-corrections"
      className="flex flex-col gap-1"
    >
      <h2
        id="pattern-corrections"
        className="font-medium text-foreground text-sm"
      >
        {t('maintenance.correctionList.corrections')}
      </h2>
      <ul className="flex flex-col divide-y divide-border">
        {corrections.map((correction) => {
          const place = placeOf(correction);
          const check = checkOf(correction);

          return (
            <li
              key={correction.id}
              data-slot="correction"
              className="flex flex-col gap-0.5 py-2 text-sm leading-6"
            >
              <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-muted-foreground">
                <Link
                  to={taskPath(slug, teamId, correction.taskId)}
                  className="underline-offset-2 hover:underline"
                >
                  {sourceOf(correction)}
                </Link>
                <time dateTime={correction.at}>
                  {correctedOn(correction.at)}
                </time>
              </span>
              {nonEmpty(correction.text) && (
                <div className="break-words text-foreground">
                  <MarkdownEditor
                    readOnly
                    keepLineBreaks
                    initialValue={correction.text}
                    placeholder=""
                    ariaLabel={`${sourceOf(correction)}, ${correctedOn(correction.at)}`}
                    className="border-none bg-transparent p-0"
                  />
                </div>
              )}
              {nonEmpty(place) && (
                <span className="break-all text-muted-foreground">{place}</span>
              )}
              {nonEmpty(check) && (
                <span className="text-muted-foreground">{check}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
