import { StationIcon } from '@/components/features/board/column/StationIcon';
import { Mention } from '@/components/shared/Mention';
import { stationShare } from '@/lib/station';

type StationMentionProps = {
  name: string;
  position: number | null | undefined;
  count: number | null | undefined;
  color: string | null | undefined;
};

export function StationMention({
  name,
  position,
  count,
  color,
}: StationMentionProps) {
  return (
    <Mention
      title={name}
      lead={
        <StationIcon
          share={stationShare(position ?? 0, count ?? 1)}
          color={color ?? undefined}
        />
      }
    >
      {name}
    </Mention>
  );
}
