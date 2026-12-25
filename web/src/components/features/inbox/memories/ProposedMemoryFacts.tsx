import { use } from 'react';

import { ExpandableText } from '@/components/shared/ExpandableText';
import { Listing } from '@/components/shared/Listing';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { Translated } from '@/components/shared/Translated';
import { VALUE_BLOCK } from '@/components/shared/value-block';
import { DockedContext } from '@/lib/decision-tray';
import { t } from '@/lib/i18n';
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

const messageOf = (memory: ProposedMemory) => {
  if (memory.forgets) {
    return 'inbox.proposedMemoryFacts.forget';
  }
  if (!nonEmpty(memory.repository)) {
    return 'inbox.proposedMemoryFacts.remember';
  }

  return memory.paths.length === 0
    ? 'inbox.proposedMemoryFacts.rememberInRepository'
    : 'inbox.proposedMemoryFacts.rememberInFiles';
};

function TargetFile({ memory }: { memory: ProposedMemory }) {
  const { folder, file } = memory.draft;

  if (!copyable(memory) || !folder || !nonEmpty(file)) {
    return null;
  }

  return (
    <p className="text-muted-foreground text-xs leading-5">
      <Translated
        message="inbox.proposedMemoryFacts.file"
        values={{ path: `${folder.repository}/${folder.path}/${file}` }}
        parts={{ file: <span className="text-foreground" /> }}
      />
    </p>
  );
}

const nextStepOf = (
  memory: ProposedMemory,
  failure: MemoryDraftFailure | null,
): string => {
  if (copyable(memory)) {
    return t('inbox.proposedMemoryFacts.spotlightCannotWriteToIts');
  }

  return failure
    ? draftFailureText(failure)
    : t('inbox.proposedMemoryFacts.spotlightIsWritingItInto');
};

const choiceOf = (memory: ProposedMemory): string => {
  const name = memory.acceptedBy?.name;

  if (memory.forgets) {
    return nonEmpty(name)
      ? t('inbox.proposedMemoryFacts.nameChoseToForget', { name })
      : t('inbox.proposedMemoryFacts.chosenToForget');
  }

  return nonEmpty(name)
    ? t('inbox.proposedMemoryFacts.nameChoseToRemember', { name })
    : t('inbox.proposedMemoryFacts.chosenToRemember');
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

  return (
    <p
      data-slot="memory-acceptance"
      className="text-muted-foreground text-sm leading-5"
    >
      {choiceOf(memory)} {nextStepOf(memory, failure)}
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
        <Translated
          message={messageOf(memory)}
          parts={{
            memory: (
              <Mention>{memory.forgets?.key ?? memory.draft.key}</Mention>
            ),
            scope: <Mention tone="value">{scopeOf(memory)}</Mention>,
            files: (
              <Listing
                items={memory.paths.map((path) => ({
                  key: path,
                  node: <Mention title={path}>{path}</Mention>,
                }))}
              />
            ),
            repository: (
              <Mention title={memory.repository ?? undefined}>
                {memory.repository}
              </Mention>
            ),
            run: (
              <Mention to={run.path} title={run.title}>
                {run.title}
              </Mention>
            ),
          }}
        />
      </Sentence>

      {docked ? (
        text
      ) : (
        <ExpandableText what={t('shared.expandableText.memory')}>
          {text}
        </ExpandableText>
      )}

      {memory.forgets && (
        <Sentence className="leading-6">{memory.forgets.reason}</Sentence>
      )}

      <TargetFile memory={memory} />

      <Acceptance memory={memory} failure={failure} />
    </div>
  );
}
