import { useCallback, useId } from 'react';

import { Modified } from '@/components/features/inbox/conversation/approval/Modified';
import { CodeBlock } from '@/components/shared/CodeBlock';
import { FACT_VALUE } from '@/components/shared/FactRow';
import { InPlaceTextarea } from '@/components/shared/form/InPlaceTextarea';
import { Listing } from '@/components/shared/Listing';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import {
  type Approval,
  type ApprovalInput,
  changedNames,
  inSentence,
  labelOf,
  readsAsCode,
  shownInputs,
} from '@/lib/approval';
import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

type ApprovalEditing = {
  edits: Readonly<Record<string, string>>;
  disabled: boolean;
  onEdit: (name: string, value: string) => void;
};

type ApprovalActionProps = {
  approval: Approval;
  editing?: ApprovalEditing;
};

const VALUE_FIELD =
  'field-sizing-content min-w-8 max-w-full rounded-full align-baseline leading-5 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-700 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70 dark:bg-emerald-500/15 dark:text-emerald-400';

export function ApprovalAction({ approval, editing }: ApprovalActionProps) {
  const id = useId();
  const focused = useCallback((node: HTMLInputElement | null) => {
    node?.focus();
  }, []);
  const changed = changedNames(approval);
  const inputs = editing ? approval.inputs : shownInputs(approval);
  const short = inputs.filter((input) => inSentence(approval, input));
  const long = inputs.filter((input) => !inSentence(approval, input));
  const first = inputs[0]?.name;
  const valueOf = (input: ApprovalInput) =>
    editing?.edits[input.name] ?? input.value;
  const marked = (input: ApprovalInput) =>
    !editing && changed.has(input.name) ? (
      <>
        {' '}
        <Modified />
      </>
    ) : null;

  return (
    <div className="flex flex-col gap-2">
      <Sentence>
        Use <Mention>{approval.name}</Mention>
        {short.length > 0 && (
          <>
            {' '}
            with{' '}
            <Listing
              items={short.map((input) => {
                const label = labelOf(approval, input);

                return {
                  key: input.name,
                  node: (
                    <>
                      {nonEmpty(label) && `${label} `}
                      {editing ? (
                        <input
                          aria-label={input.name}
                          value={valueOf(input)}
                          disabled={editing.disabled}
                          ref={input.name === first ? focused : undefined}
                          onChange={(event) =>
                            editing.onEdit(input.name, event.target.value)
                          }
                          className={VALUE_FIELD}
                        />
                      ) : (
                        <Mention tone="value" title={input.value}>
                          {input.value}
                        </Mention>
                      )}
                      {marked(input)}
                    </>
                  ),
                };
              })}
            />
          </>
        )}
        {long.length > 0 ? ':' : '.'}
      </Sentence>

      {long.map((input) => {
        const label = labelOf(approval, input);
        const code = readsAsCode(approval, input);
        const fieldId = `${id}-${input.name}`;

        return (
          <div key={input.name} className="flex flex-col gap-0.5">
            {nonEmpty(label) && (
              <label
                htmlFor={editing ? fieldId : undefined}
                className="text-muted-foreground text-xs leading-5 first-letter:uppercase"
              >
                {label}
                {marked(input)}
              </label>
            )}
            {editing ? (
              <InPlaceTextarea
                id={fieldId}
                aria-label={nonEmpty(label) ? undefined : input.name}
                value={valueOf(input)}
                disabled={editing.disabled}
                autoFocus={input.name === first}
                onChange={(event) =>
                  editing.onEdit(input.name, event.target.value)
                }
                className={cn(code && 'font-mono text-[11px] leading-[1.6]')}
              />
            ) : code ? (
              <CodeBlock command={input.value} className="px-2.5 py-1.5" />
            ) : (
              <p className={FACT_VALUE}>{input.value}</p>
            )}
            {!nonEmpty(label) && marked(input)}
          </div>
        );
      })}
    </div>
  );
}
