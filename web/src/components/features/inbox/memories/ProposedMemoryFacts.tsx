import { use } from 'react';

import { ExpandableText } from '@/components/shared/ExpandableText';
import { Listing } from '@/components/shared/Listing';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { VALUE_BLOCK } from '@/components/shared/value-block';
import { DockedContext } from '@/lib/decision-tray';
import {
  copyable,
  draftFailureText,
  type MemoryDraftFailure,
  type ProposedMemory,
  scopeOf,
  type SourceRun,
  writing,
} from '@/lib/memory';
import { nonEmpty } from '@/lib/non-empty';

type ProposedMemoryFactsProps = {
  memory: ProposedMemory;
  failure: MemoryDraftFailure | null;
  run: SourceRun;
  bodyId: string;
};

function MemoryFiles({ memory }: { memory: ProposedMemory }) {
  if (!nonEmpty(memory.repository)) {
    return null;
  }

  const repository = (
    <Mention title={memory.repository}>{memory.repository}</Mention>
  );

  if (memory.paths.length === 0) {
    return <> in {repository}</>;
  }

  return (
    <>
      {' '}
      in{' '}
      <Listing
        items={memory.paths.map((path) => ({
          key: path,
          node: <Mention title={path}>{path}</Mention>,
        }))}
      />{' '}
      of {repository}
    </>
  );
}

function TargetFile({ memory }: { memory: ProposedMemory }) {
  const { folder, file } = memory.draft;

  if (!copyable(memory) || !folder || !nonEmpty(file)) {
    return null;
  }

  return (
    <p className="text-muted-foreground text-xs leading-5">
      File:{' '}
      <span className="text-foreground">{`${folder.repository}/${folder.path}/${file}`}</span>
    </p>
  );
}

const nextStepOf = (
  memory: ProposedMemory,
  failure: MemoryDraftFailure | null,
): string => {
  if (copyable(memory)) {
    return 'Spotlight cannot write to its memory folder. Copy it into your configuration.';
  }

  return failure
    ? draftFailureText(failure)
    : 'Spotlight is writing it into the memory pull request.';
};

function Acceptance({
  memory,
  failure,
}: {
  memory: ProposedMemory;
  failure: MemoryDraftFailure | null;
}) {
  if (!writing(memory) && !copyable(memory)) {
    return null;
  }

  const verb = memory.forgets ? 'forget' : 'remember';
  const name = memory.acceptedBy?.name;
  const chosen = nonEmpty(name)
    ? `${name} chose to ${verb} it.`
    : `Chosen to ${verb}.`;

  return (
    <p
      data-slot="memory-acceptance"
      className="text-muted-foreground text-sm leading-5"
    >
      {chosen} {nextStepOf(memory, failure)}
    </p>
  );
}

export function ProposedMemoryFacts({
  memory,
  failure,
  run,
  bodyId,
}: ProposedMemoryFactsProps) {
  const docked = use(DockedContext) !== null;
  const text = (
    <p id={bodyId} className={VALUE_BLOCK}>
      {memory.body}
    </p>
  );

  return (
    <div className="flex flex-col gap-2">
      <Sentence>
        {memory.forgets ? (
          <>
            Forget <Mention>{memory.forgets.key}</Mention>, proposed in{' '}
          </>
        ) : (
          <>
            Remember this as <Mention>{memory.draft.key}</Mention> for{' '}
            <Mention tone="value">{scopeOf(memory)}</Mention>
            <MemoryFiles memory={memory} />, learned in{' '}
          </>
        )}
        <Mention to={run.path} title={run.title}>
          {run.title}
        </Mention>
        .
      </Sentence>

      {docked ? text : <ExpandableText what="memory">{text}</ExpandableText>}

      {memory.forgets && (
        <Sentence className="leading-6">{memory.forgets.reason}</Sentence>
      )}

      <TargetFile memory={memory} />

      <Acceptance memory={memory} failure={failure} />
    </div>
  );
}
