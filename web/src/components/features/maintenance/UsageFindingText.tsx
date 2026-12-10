import { Fragment, useId } from 'react';

import { StationMention } from '@/components/features/board/column/StationMention';
import { UsageExampleRun } from '@/components/features/maintenance/UsageExampleRun';
import { Sentence } from '@/components/shared/Sentence';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { TrailLink } from '@/components/shell/layout/TrailLink';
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

function Parts({ parts }: { parts: readonly FindingPart[] }) {
  return parts.map((part, index) => <Part key={index} part={part} />);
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
  index === 0 ? '' : index === count - 1 ? ' and ' : ', ';

const namesOf = (examples: readonly UsageExample[]): string[] => {
  const titles = examples.map((each) => each.taskTitle);

  return examples.map((each) => {
    const at = `Run on ${exampleRunAt(each.beganAt)}`;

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
  lead,
  examples,
}: {
  slug: string;
  teamId: string;
  lead: string;
  examples: readonly UsageExample[];
}) {
  const names = namesOf(examples);

  return (
    <Sentence className="leading-6">
      {`${lead}: `}
      {examples.map((example, index) => (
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
      ))}
      .
    </Sentence>
  );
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
  const [first, ...rest] = prose.paragraphs;
  const lead = prose.examplesLead ?? 'Example runs';
  const { examples } = finding;

  return (
    <div data-slot="usage-finding" className="flex max-w-prose flex-col gap-3">
      {first !== undefined && (
        <Sentence>
          <Parts parts={first} />
        </Sentence>
      )}
      {prose.share !== null && <ShareBar share={prose.share} />}
      {rest.map((paragraph, index) => (
        <Sentence key={index}>
          <Parts parts={paragraph} />
        </Sentence>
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
          <ExampleLinks
            slug={slug}
            teamId={teamId}
            lead={lead}
            examples={examples}
          />
        ))}
      {prose.proposal !== null && (
        <section aria-labelledby={proposalId} className="mt-2">
          <h4
            id={proposalId}
            className="text-muted-foreground text-sm leading-6"
          >
            Proposed change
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
