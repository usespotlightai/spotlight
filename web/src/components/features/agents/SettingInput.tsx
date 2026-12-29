import { type ReactNode, useState } from 'react';

import { FieldInput } from '@/components/shared/form/FieldInput';
import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

type SettingInputProps = {
  id: string;
  value: string;
  // What is wrong with the text, or null where it can be saved.
  problemWith?: (text: string) => string | null;
  sanitize?: (text: string) => string;
  // Whether leaving it empty brings back what was there.
  required?: boolean;
  prefix?: ReactNode;
  maxLength: number;
  placeholder?: string;
  inputMode?: 'numeric';
  className: string;
  onSave: (value: string) => void;
};

/** A setting of one line. It saves when the person leaves it or presses Enter. */
export function SettingInput({
  id,
  value,
  problemWith,
  sanitize,
  required = false,
  prefix,
  className,
  onSave,
  ...input
}: SettingInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const problem =
    draft === null || draft.trim() === ''
      ? null
      : (problemWith?.(draft.trim()) ?? null);

  const save = () => {
    const next = draft?.trim();

    if (next === undefined || problem !== null) {
      return;
    }

    setDraft(null);

    if (next !== value && (nonEmpty(next) || !required)) {
      onSave(next);
    }
  };

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div className="relative">
        {prefix !== undefined && (
          <span
            aria-hidden
            className="absolute inset-y-0 left-2.5 flex items-center text-muted-foreground text-sm"
          >
            {prefix}
          </span>
        )}
        <FieldInput
          {...input}
          id={id}
          autoComplete="off"
          spellCheck={false}
          value={draft ?? value}
          aria-invalid={problem !== null || undefined}
          aria-describedby={problem === null ? undefined : `${id}-problem`}
          onChange={({ target }) =>
            setDraft(sanitize ? sanitize(target.value) : target.value)
          }
          onBlur={save}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              return;
            }

            if (event.key === 'Enter') {
              save();
            } else if (event.key === 'Escape' && draft !== null) {
              event.stopPropagation();
              setDraft(null);
            }
          }}
          className={cn(prefix !== undefined && 'pl-6')}
        />
      </div>
      {problem !== null && (
        <p
          id={`${id}-problem`}
          role="alert"
          className="text-destructive text-xs"
        >
          {problem}
        </p>
      )}
    </div>
  );
}
