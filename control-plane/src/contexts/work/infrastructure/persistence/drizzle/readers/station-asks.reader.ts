import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  StationAskRow,
  StationAsks,
  StationAsksPlace,
  StationAsksPort,
  StationAsksRead,
} from '@work/application/ports/station-asks.port';
import { sql } from 'drizzle-orm';

type AskRow = {
  readonly task_id: string;
  readonly run_id: string;
  readonly position: number;
  readonly at: Date | string;
  readonly suggests_closing: boolean;
  readonly station_position: number;
  readonly answer_position: number | null;
  readonly answer_at: Date | string | null;
  readonly next_run_id: string | null;
  readonly next_kind: string | null;
  readonly moved_by: string | null;
  readonly to_position: number | null;
};

const askOf = (row: AskRow): StationAskRow => ({
  taskId: row.task_id,
  runId: row.run_id,
  position: row.position,
  askedAt: new Date(row.at),
  stationPosition: row.station_position,
  suggestsDone: row.suggests_closing,
  answer:
    row.answer_position === null || row.answer_at === null
      ? null
      : { position: row.answer_position, at: new Date(row.answer_at) },
  next:
    row.next_kind === null
      ? null
      : {
          runId: row.next_run_id,
          kind: row.next_kind,
          move:
            row.moved_by === null
              ? null
              : { by: row.moved_by, toPosition: row.to_position },
        },
});

@Injectable()
export class DrizzleStationAsks implements StationAsksPort {
  constructor(private readonly context: DrizzleContext) {}

  async between(
    place: StationAsksPlace,
    read: StationAsksRead,
  ): Promise<StationAsks> {
    const result = await this.context.db.execute<AskRow>(sql`
      select ask.task_id, ask.run_id, ask.position, ask.at, ask.suggests_closing,
        here.position as station_position,
        answer.position as answer_position, answer.at as answer_at,
        next.run_id as next_run_id, next.kind as next_kind,
        next.move ->> 'by' as moved_by, moved_to.position as to_position
      from task_note ask
      join work_station here on here.station_id = ask.station_id
      left join lateral (
        select said.position, said.at
        from task_note said
        where said.task_id = ask.task_id
          and said.position = ask.position + 1
          and said.kind = 'answered'
          and said.voice = 'person'
      ) answer on true
      left join lateral (
        select later.run_id, later.kind, later.move
        from task_note later
        where later.task_id = ask.task_id
          and later.position > answer.position
          and later.voice = 'station'
        order by later.position
        limit 1
      ) next on true
      left join work_station moved_to on moved_to.station_id = next.move ->> 'to'
      where ask.station_id = ${place.stationId}
        and here.workspace_id = ${place.workspaceId}
        and here.team_id = ${place.teamId}
        and ask.kind = 'asked'
        and ask.voice = 'station'
        and ask.form = 'words'
        and ask.run_id is not null
        and ask.at > ${read.after.toISOString()}::timestamptz
        and ask.at <= ${read.until.toISOString()}::timestamptz
      order by ask.at, ask.task_id collate "C", ask.position
      limit ${read.cap + 1}
    `);

    return {
      asks: result.rows.slice(0, read.cap).map(askOf),
      cut: result.rows.length > read.cap,
    };
  }
}
