import { type SubmitEvent, useId, useState } from 'react';

import { FieldInput } from '@/components/shared/form/FieldInput';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { LONGEST_SLUG, sanitizeSlug, slugify } from '@/lib/slug';

type CreatePoolFormProps = {
  suggestedName: string;
  creating: boolean;
  refusal: string | null;
  onCreate: (name: string) => void;
  onEdit: () => void;
};

export function CreatePoolForm({
  suggestedName,
  creating,
  refusal,
  onCreate,
  onEdit,
}: CreatePoolFormProps) {
  const nameId = useId();
  const hintId = useId();
  const refusalId = useId();
  const refused = nonEmpty(refusal);
  const [name, setName] = useState('');
  const named = slugify(name) || suggestedName;

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    onCreate(named);
  };

  return (
    <form onSubmit={onSubmit} className="flex max-w-md flex-col gap-1.5">
      <label htmlFor={nameId} className="font-medium text-foreground text-xs">
        {t('runners.createPoolForm.poolName')}
      </label>

      <div className="flex gap-2">
        <FieldInput
          id={nameId}
          name="name"
          placeholder={suggestedName}
          aria-invalid={refused || undefined}
          aria-describedby={refused ? `${refusalId} ${hintId}` : hintId}
          autoComplete="off"
          spellCheck={false}
          maxLength={LONGEST_SLUG}
          disabled={creating}
          value={name}
          onChange={(event) => {
            setName(sanitizeSlug(event.target.value));
            onEdit();
          }}
        />

        <Button type="submit" disabled={creating}>
          {t('runners.createPoolForm.createPool')}
        </Button>
      </div>

      {refused && (
        <p id={refusalId} role="alert" className="text-destructive text-xs">
          {refusal}
        </p>
      )}

      <p id={hintId} className="text-muted-foreground text-xs">
        {t('runners.createPoolForm.leaveItEmptyToUse', { suggestedName })}
      </p>
    </form>
  );
}
