import { use } from 'react';

import { MemoryScopeRows } from '@/components/features/memory/MemoryScopeRows';
import { ExpandableText } from '@/components/shared/ExpandableText';
import { FACT_LABEL, FACT_VALUE, FactRow } from '@/components/shared/FactRow';
import { InPlaceTextarea } from '@/components/shared/form/InPlaceTextarea';
import { TEXT_LINK } from '@/components/shared/text-link';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { DockedContext } from '@/lib/decision-tray';
import {
  MAX_MEMORY_BODY,
  type ProposedMemory,
  type SourceRun,
} from '@/lib/memory';

type ProposedMemoryFactsProps = {
  memory: ProposedMemory;
  run: SourceRun;
  editing: boolean;
  pending: boolean;
  body: string;
  bodyId: string;
  onBody: (body: string) => void;
};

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
    <p id={bodyId} className={FACT_VALUE}>
      {memory.body}
    </p>
  );

  return (
    <dl>
      {memory.retires && (
        <FactRow>
          <dt className={FACT_LABEL}>Retires</dt>
          <dd className={FACT_VALUE}>{memory.retires.handle}</dd>
        </FactRow>
      )}

      {memory.retires && (
        <FactRow>
          <dt className={FACT_LABEL}>Reason</dt>
          <dd className={FACT_VALUE}>{memory.retires.reason}</dd>
        </FactRow>
      )}

      <FactRow>
        <dt className={FACT_LABEL}>Memory</dt>
        <dd>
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
        </dd>
      </FactRow>

      {memory.similarTo && (
        <FactRow>
          <dt className={FACT_LABEL}>Similar to</dt>
          <dd className={FACT_VALUE}>
            <p>
              {memory.similarTo.handle}{' '}
              <span className="text-muted-foreground">
                {memory.similarTo.body}
              </span>
            </p>
            <p className="mt-1">{memory.similarTo.reason}</p>
          </dd>
        </FactRow>
      )}

      <MemoryScopeRows memory={memory} />

      <FactRow>
        <dt className={FACT_LABEL}>Source</dt>
        <dd className={FACT_VALUE}>
          <TrailLink to={run.path} className={TEXT_LINK}>
            {run.title}
          </TrailLink>
        </dd>
      </FactRow>
    </dl>
  );
}
