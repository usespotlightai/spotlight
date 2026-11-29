import { StationIcon } from '@/components/features/board/column/StationIcon';
import { Mention } from '@/components/shared/Mention';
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
  return (
    <>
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
      {nonEmpty(line) && (
        <>
          {' '}
          in <Mention title={line}>{line}</Mention>
        </>
      )}
    </>
  );
}
