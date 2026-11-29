import { useRoll } from '@/hooks/useRoll';

export function RollingNumber({ value }: { value: number }) {
  const { column, from } = useRoll(value);

  if (from === null) {
    return value;
  }

  const [top, bottom] = value < from ? [value, from] : [from, value];

  return (
    <span className="inline-flex h-[1lh] items-start [clip-path:inset(0)]">
      <span ref={column} className="flex flex-col">
        <span>{top}</span>
        <span>{bottom}</span>
      </span>
    </span>
  );
}
