import { StationIcon } from '@/components/features/board/column/StationIcon';
import { Mention } from '@/components/shared/Mention';
import { Translated } from '@/components/shared/Translated';
import { nonEmpty } from '@/lib/non-empty';
import { stationShare } from '@/lib/station';

type StationMentionProps = {
  name: string;
  position: number | null | undefined;
  count: number | null | undefined;
  color: string | null | undefined;
  line?: string | null;
};

export function StationMention({
  name,
  position,
  count,
  color,
  line,
}: StationMentionProps) {
  const station = (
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

  return nonEmpty(line) ? (
    <Translated
      message="board.stationMention.stationInLine"
      parts={{ station, line: <Mention title={line}>{line}</Mention> }}
    />
  ) : (
    station
  );
}
