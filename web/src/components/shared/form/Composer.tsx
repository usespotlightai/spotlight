import {
  type SubmitEvent,
  type KeyboardEvent,
  type ReactNode,
  useState,
} from 'react';

import { AutoGrowTextarea } from '@/components/shared/form/AutoGrowTextarea';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { useKeptTexts } from '@/lib/kept-texts';
import { nonEmpty } from '@/lib/non-empty';

type ComposerProps = {
  label: string;
  submitLabel: string;
  placeholder: string;
  max?: number;
  initial?: string;
  /** The place the text is for, where it must outlive this box until it is sent or cancelled. */
  keepAs?: string;
  avatar?: ReactNode;
  aside?: ReactNode;
  autoFocus?: boolean;
  pending: boolean;
  onSubmit: (body: string) => void;
  onCancel?: () => void;
};

export function Composer({
  label,
  submitLabel,
  placeholder,
  max,
  initial = '',
  keepAs,
  avatar,
  aside,
  autoFocus = true,
  pending,
  onSubmit,
  onCancel,
}: ComposerProps) {
  const kept = useKeptTexts();
  const [body, setBody] = useState(
    () => (nonEmpty(keepAs) ? kept?.get(keepAs) : undefined) ?? initial,
  );
  const ready = body.trim().length > 0 && !pending;

  const write = (text: string) => {
    setBody(text);
    if (nonEmpty(keepAs) && nonEmpty(text)) {
      kept?.set(keepAs, text);
    } else if (nonEmpty(keepAs)) {
      kept?.delete(keepAs);
    }
  };

  const cancel =
    onCancel &&
    (() => {
      if (nonEmpty(keepAs)) {
        kept?.delete(keepAs);
      }
      onCancel();
    });

  const submit = (event?: SubmitEvent) => {
    event?.preventDefault();

    if (ready) {
      onSubmit(body);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      submit();
    }
    if (event.key === 'Escape') {
      cancel?.();
    }
  };

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-1 rounded-lg border-[0.5px] border-border bg-card px-2 pt-1.5 pb-1 shadow-xs"
    >
      <div className="flex gap-2">
        {Boolean(avatar) && (
          <div className="flex size-5 shrink-0 items-center justify-center *:size-5!">
            {avatar}
          </div>
        )}
        <AutoGrowTextarea
          aria-label={label}
          placeholder={placeholder}
          maxLength={max}
          value={body}
          onChange={(event) => write(event.target.value)}
          onKeyDown={onKeyDown}
          className="max-h-72 min-h-16 p-0 font-sans text-xs leading-5"
          autoFocus={autoFocus}
        />
      </div>

      <div className="flex items-center justify-end gap-2">
        {aside}
        {cancel && (
          <Button type="button" variant="ghost" onClick={cancel}>
            {t('common.action.cancel')}
          </Button>
        )}
        <Button type="submit" disabled={!ready}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
