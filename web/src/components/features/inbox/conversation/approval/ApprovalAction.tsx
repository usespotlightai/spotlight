import { useCallback, useId } from 'react';

import { Modified } from '@/components/features/inbox/conversation/approval/Modified';
import { CodeBlock } from '@/components/shared/CodeBlock';
import { AutoGrowTextarea } from '@/components/shared/form/AutoGrowTextarea';
import { Listing } from '@/components/shared/Listing';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { Translated } from '@/components/shared/Translated';
import {
  EDITABLE_VALUE_BLOCK,
  VALUE_BLOCK,
} from '@/components/shared/value-block';
import {
  type Approval,
  type ApprovalInput,
  changedNames,
  inSentence,
  labelOf,
  readsAsCode,
  shownInputs,
  whyAsked,
} from '@/lib/approval';
import { t } from '@/lib/i18n';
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
  const labelled = long.length > 1;
  const why = whyAsked(approval);
  const valueOf = (input: ApprovalInput) =>
    editing?.edits[input.name] ?? input.value;
  const nameOf = (input: ApprovalInput) =>
    labelOf(approval, input) ?? input.name;
  const marked = (input: ApprovalInput) =>
    !editing && changed.has(input.name) ? (
      <>
        {' '}
        <Modified />
      </>
    ) : null;

  const shortItems = short.map((input) => {
    const label = labelOf(approval, input);

    return {
      key: input.name,
      node: (
        <>
          {nonEmpty(label) && `${label} `}
          {editing ? (
            <input
              ref={input.name === first ? focused : undefined}
              aria-label={input.name}
              value={valueOf(input)}
              disabled={editing.disabled}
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
  });
  const longItems = long.map((input) => ({
    key: input.name,
    node: (
      <>
        {t('inbox.approvalAction.inputReference', { input: nameOf(input) })}
        {!labelled && marked(input)}
      </>
    ),
  }));

  return (
    <div className="flex flex-col gap-2">
      <Sentence>
        <Translated
          message={
            inputs.length === 0
              ? 'inbox.approvalAction.use'
              : long.length === 0
                ? 'inbox.approvalAction.useWith'
                : 'inbox.approvalAction.useWithBelow'
          }
          parts={{
            tool: <Mention>{approval.name}</Mention>,
            inputs: <Listing items={[...shortItems, ...longItems]} />,
          }}
        />
      </Sentence>

      {long.map((input) => {
        const code = readsAsCode(approval, input);
        const fieldId = `${id}-${input.name}`;

        return (
          <div key={input.name} className="flex flex-col gap-1">
            {labelled && (
              <label
                htmlFor={editing ? fieldId : undefined}
                className="text-muted-foreground text-xs leading-5 first-letter:uppercase"
              >
                {nameOf(input)}
                {marked(input)}
              </label>
            )}
            {editing ? (
              <AutoGrowTextarea
                id={fieldId}
                autoFocus={input.name === first}
                aria-label={labelled ? undefined : input.name}
                value={valueOf(input)}
                disabled={editing.disabled}
                onChange={(event) =>
                  editing.onEdit(input.name, event.target.value)
                }
                className={cn(
                  EDITABLE_VALUE_BLOCK,
                  code && 'font-mono text-[11px] leading-[1.6]',
                )}
              />
            ) : code ? (
              <CodeBlock command={input.value} className="px-2.5 py-1.5" />
            ) : (
              <p className={VALUE_BLOCK}>{input.value}</p>
            )}
          </div>
        );
      })}

      {why !== null && (
        <p className="text-muted-foreground text-xs leading-5">{why}</p>
      )}
    </div>
  );
}
