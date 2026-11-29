import { use } from 'react';

import { MemoryKindLabel } from '@/components/features/memory/MemoryKindLabel';
import { ExpandableText } from '@/components/shared/ExpandableText';
import { InPlaceTextarea } from '@/components/shared/form/InPlaceTextarea';
import { Listing } from '@/components/shared/Listing';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { DockedContext } from '@/lib/decision-tray';
import {
  MAX_MEMORY_BODY,
  type ProposedMemory,
  scopeOf,
  type SourceRun,
} from '@/lib/memory';
import { nonEmpty } from '@/lib/non-empty';

type ProposedMemoryFactsProps = {
  memory: ProposedMemory;
  run: SourceRun;
  editing: boolean;
  pending: boolean;
  body: string;
  bodyId: string;
  onBody: (body: string) => void;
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

export function ProposedMemoryFacts({
  memory,
  run,
  editing,
  pending,
  body,
  bodyId,
  onBody,
}: ProposedMemoryFactsProps) {
  const docked = use(DockedContext) !== null;
  const text = (
    <p
      id={bodyId}
      className="whitespace-pre-wrap break-words text-foreground text-sm leading-6"
    >
      {memory.body}
    </p>
  );

  return (
    <div className="flex flex-col gap-2">
      <Sentence>
        {memory.retires ? (
          <>
            Retire <Mention>{memory.retires.handle}</Mention>, the
          </>
        ) : (
          'Remember this'
        )}{' '}
        <MemoryKindLabel kind={memory.kind} mention /> for{' '}
        <Mention tone="value">{scopeOf(memory)}</Mention>
        <MemoryFiles memory={memory} />,{' '}
        {memory.retires ? 'proposed in' : 'learned in'}{' '}
        <Mention to={run.path} title={run.title}>
          {run.title}
        </Mention>
        .
      </Sentence>

      {editing ? (
        <InPlaceTextarea
          id={bodyId}
          value={body}
          disabled={pending}
          autoFocus
          maxLength={MAX_MEMORY_BODY}
          onChange={(event) => onBody(event.target.value)}
          aria-label="The memory as it should be"
        />
      ) : docked ? (
        text
      ) : (
        <ExpandableText what="memory">{text}</ExpandableText>
      )}

      {memory.retires && (
        <Sentence className="leading-6">{memory.retires.reason}</Sentence>
      )}

      {memory.similarTo && (
        <Sentence>
          Similar to <Mention>{memory.similarTo.handle}</Mention>:{' '}
          <span className="text-foreground">{memory.similarTo.body}</span>{' '}
          <span>{memory.similarTo.reason}</span>
        </Sentence>
      )}
    </div>
  );
}
