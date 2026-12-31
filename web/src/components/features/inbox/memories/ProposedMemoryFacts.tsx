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
  alikeOf,
  copyable,
  draftFailureText,
  fromAnAnswer,
  type MemoryDraftFailure,
  type ProposedMemory,
  scopeOf,
  type MemorySourcePage,
  writing,
} from '@/lib/memory';
import { nonEmpty } from '@/lib/non-empty';

type ProposedMemoryFactsProps = {
  memory: ProposedMemory;
  failure: MemoryDraftFailure | null;
  source: MemorySourcePage;
  bodyId: string;
};

const messageOf = (memory: ProposedMemory) => {
  if (memory.forgets) {
    return fromAnAnswer(memory)
      ? 'inbox.proposedMemoryFacts.forgetFromAnswer'
      : 'inbox.proposedMemoryFacts.forget';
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

function Answer({ memory }: { memory: ProposedMemory }) {
  const answer = memory.notes.at(0);

  if (!fromAnAnswer(memory) || !answer) {
    return null;
  }

  const name = answer.author?.name;

  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="text-muted-foreground text-xs leading-5">
        {nonEmpty(name)
          ? t('inbox.proposedMemoryFacts.wrote', { name })
          : t('inbox.proposedMemoryFacts.unknownWrote')}
      </figcaption>
      <ExpandableText what={t('shared.expandableText.answer')}>
        <blockquote className="whitespace-pre-wrap break-words text-sm leading-6">
          {answer.text}
        </blockquote>
      </ExpandableText>
    </figure>
  );
}

function AlikeMemories({ memory }: { memory: ProposedMemory }) {
  const alike = alikeOf(memory);

  if (alike.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1">
      <p className="text-muted-foreground text-xs leading-5">
        {t('inbox.proposedMemoryFacts.alike')}
      </p>
      <ul className="flex flex-col gap-1.5">
        {alike.map((each) => (
          <li
            key={each.key}
            className="flex flex-col items-start text-sm leading-6"
          >
            <span className="break-words">{each.body}</span>
            <span className="text-muted-foreground text-xs leading-5 [overflow-wrap:anywhere]">
              {each.key}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const nextStepOf = (
  memory: ProposedMemory,
  failure: MemoryDraftFailure | null,
): string => {
  if (copyable(memory)) {
    return t('inbox.proposedMemoryFacts.copyRequired');
  }

  return failure
    ? draftFailureText(failure)
    : t('inbox.proposedMemoryFacts.writingPullRequest');
};

const choiceOf = (memory: ProposedMemory): string => {
  const name = memory.acceptedBy?.name;

  if (memory.forgets) {
    return nonEmpty(name)
      ? t('inbox.proposedMemoryFacts.forgottenBy', { name })
      : t('inbox.proposedMemoryFacts.forgottenByUnknown');
  }

  return nonEmpty(name)
    ? t('inbox.proposedMemoryFacts.rememberedBy', { name })
    : t('inbox.proposedMemoryFacts.rememberedByUnknown');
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
  source,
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
              <Mention to={source.path} title={source.title}>
                {source.title}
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

      <Answer memory={memory} />

      <AlikeMemories memory={memory} />

      <TargetFile memory={memory} />

      <Acceptance memory={memory} failure={failure} />
    </div>
  );
}
