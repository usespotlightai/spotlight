import { MenuPicker, type PickerOption } from '@/components/shared/MenuPicker';
import { t } from '@/lib/i18n';
import { RANGES, rangeOf } from '@/lib/range';

export function RangePicker({
  value,
  onChange,
  ranges = RANGES,
}: {
  value: string;
  onChange: (id: string) => void;
  ranges?: readonly PickerOption[];
}) {
  return (
    <MenuPicker
      label={t('shared.rangePicker.timeRange')}
      value={value}
      options={ranges}
      selected={ranges.find((range) => range.id === value) ?? rangeOf(value)}
      onChange={onChange}
    />
  );
}
