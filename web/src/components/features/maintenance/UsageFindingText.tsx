import { Fragment, useId } from 'react';

import { StationMention } from '@/components/features/board/column/StationMention';
import { UsageExampleRun } from '@/components/features/maintenance/UsageExampleRun';
import { Sentence } from '@/components/shared/Sentence';
import { Translated } from '@/components/shared/Translated';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { t } from '@/lib/i18n';
import {
  exampleRunAt,
  type FindingPart,
  type FindingProse,
  type FindingShare,
  quotesOutput,
  type UsageExample,
  type UsageFinding,
} from '@/lib/maintenance';
import { runPath } from '@/lib/run';

type UsageFindingTextProps = {
  slug: string;
  teamId: string;
  finding: UsageFinding & { prose: FindingProse };
};

const SHORT_VALUE = 24;

const valueClassOf = (text: string): string =>
  text.length > SHORT_VALUE
    ? 'break-words font-medium text-foreground'
    : 'whitespace-nowrap font-medium text-foreground';

const RUN_LINK =
  'rounded-sm font-medium text-foreground underline decoration-muted-foreground/50 underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring';

function Part({ part }: { part: FindingPart }) {
  if (part.kind === 'text') {
    return part.text;
  }

  if (part.kind === 'station' && part.icon !== null) {
    return (
      <StationMention
        name={part.text}
        position={part.icon.position}
        count={part.icon.count}
        color={part.icon.color}
      />
    );
  }

  return <span className={valueClassOf(part.text)}>{part.text}</span>;
}

const keyedOf = <T,>(
  items: readonly T[],
  textOf: (item: T) => string,
): { key: string; item: T }[] => {
  const seen = new Map<string, number>();

  return items.map((item) => {
    const text = textOf(item);
    const times = (seen.get(text) ?? 0) + 1;
    seen.set(text, times);

    return { key: `${text}#${times}`, item };
  });
};

const textOfPart = (part: FindingPart): string => `${part.kind}:${part.text}`;

const textOfParagraph = (parts: readonly FindingPart[]): string =>
  parts.map(textOfPart).join('');

function Parts({ parts }: { parts: readonly FindingPart[] }) {
  return keyedOf(parts, textOfPart).map(({ key, item }) => (
    <Part key={key} part={item} />
  ));
}

function ShareBar({ share }: { share: FindingShare }) {
  const rest = 100 - share.percent;

  return (
    <div
      role="img"
      aria-label={`${share.part} ${share.percent}%, ${share.rest} ${rest}%`}
      className="flex flex-col gap-1"
    >
      <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="bg-foreground/70"
          style={{ width: `${share.percent}%` }}
        />
      </div>
      <div className="flex justify-between text-muted-foreground text-xs">
        <span>{`${share.part} ${share.percent}%`}</span>
        <span>{`${share.rest} ${rest}%`}</span>
      </div>
    </div>
  );
}

const separatorOf = (index: number, count: number): string =>
  index === 0
    ? ''
    : index === count - 1
      ? t('maintenance.usageFindingText.beforeTheLastRun')
      : t('maintenance.usageFindingText.betweenRuns');

const namesOf = (examples: readonly UsageExample[]): string[] => {
  const titles = examples.map((each) => each.taskTitle);

  return examples.map((each) => {
    const at = t('maintenance.usageFindingText.runOnBeganAt', {
      beganAt: exampleRunAt(each.beganAt),
    });

    if (each.taskTitle === null) {
      return at;
    }

    return titles.filter((title) => title === each.taskTitle).length > 1
      ? `${each.taskTitle}, ${at}`
      : each.taskTitle;
  });
};

function ExampleLinks({
  slug,
  teamId,
  examples,
}: {
  slug: string;
  teamId: string;
  examples: readonly UsageExample[];
}) {
  const names = namesOf(examples);

  return examples.map((example, index) => (
    <Fragment key={example.runId}>
      {separatorOf(index, examples.length)}
      <WithTooltip tooltip={example.note}>
        <TrailLink
          to={runPath(slug, teamId, example.runId)}
          className={RUN_LINK}
        >
          {names[index]}
        </TrailLink>
      </WithTooltip>
    </Fragment>
  ));
}

function ExampleList({
  slug,
  teamId,
  lead,
  examples,
}: {
  slug: string;
  teamId: string;
  lead: string;
  examples: readonly UsageExample[];
}) {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <h4 id={headingId} className="text-muted-foreground text-sm leading-6">
        {lead}
      </h4>
      <ul className="flex flex-col divide-y divide-border">
        {examples.map((example) => (
          <UsageExampleRun
            key={example.runId}
            slug={slug}
            teamId={teamId}
            example={example}
          />
        ))}
      </ul>
    </section>
  );
}

export function UsageFindingText({
  slug,
  teamId,
  finding,
}: UsageFindingTextProps) {
  const proposalId = useId();
  const { prose } = finding;
  const paragraphs = keyedOf(prose.paragraphs, textOfParagraph);
  const lead =
    prose.examplesLead ?? t('maintenance.usageFindingText.exampleRuns');
  const { examples } = finding;

  return (
    <div data-slot="usage-finding" className="flex max-w-prose flex-col gap-3">
      {paragraphs.map(({ key, item }, position) => (
        <Fragment key={key}>
          <Sentence>
            <Parts parts={item} />
          </Sentence>
          {position === 0 && prose.share !== null && (
            <ShareBar share={prose.share} />
          )}
        </Fragment>
      ))}
      {examples.length > 0 &&
        (quotesOutput(finding) ? (
          <ExampleList
            slug={slug}
            teamId={teamId}
            lead={lead}
            examples={examples}
          />
        ) : (
          <Sentence className="leading-6">
            <Translated
              message="maintenance.usageFindingText.leadAndRuns"
              parts={{
                runs: (
                  <ExampleLinks
                    slug={slug}
                    teamId={teamId}
                    examples={examples}
                  />
                ),
              }}
              values={{ lead }}
            />
          </Sentence>
        ))}
      {prose.proposal !== null && (
        <section aria-labelledby={proposalId} className="mt-2">
          <h4
            id={proposalId}
            className="text-muted-foreground text-sm leading-6"
          >
            {t('maintenance.usageFindingText.proposedChange')}
          </h4>
          <p
            data-slot="usage-proposal"
            className="text-foreground text-sm leading-6"
          >
            <Parts parts={prose.proposal} />
          </p>
        </section>
      )}
    </div>
  );
}
