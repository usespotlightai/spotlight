import { AutoGrowTextarea } from '@/components/shared/form/AutoGrowTextarea';
import { EDITABLE_VALUE_BLOCK } from '@/components/shared/value-block';
import {
  MAX_NOTE,
  NOTE_PLACEHOLDER,
  WHAT_WAS_WRONG_PLACEHOLDER,
} from '@/lib/judge-disagreement';

type DisagreementNoteProps = {
  label: string;
  required: boolean;
  pending: boolean;
  value: string;
  onChange: (note: string) => void;
};

export function DisagreementNote({
  label,
  required,
  pending,
  value,
  onChange,
}: DisagreementNoteProps) {
  return (
    <AutoGrowTextarea
      aria-label={label}
      className={EDITABLE_VALUE_BLOCK}
      placeholder={required ? WHAT_WAS_WRONG_PLACEHOLDER : NOTE_PLACEHOLDER}
      maxLength={MAX_NOTE}
      required={required}
      disabled={pending}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
