import { Inject, Injectable } from '@nestjs/common';
import type {
  ChangeNotice,
  HeldNotice,
  SequencedNotice,
} from '@platform/live/change-notices';
import { isLiveChannel, type LiveChannel } from '@platform/live/live-feed.port';
import type {
  ChannelChanges,
  ChannelLog,
  LastNotices,
  LiveNoticeLogPort,
  LivePositions,
  NumberedAgo,
} from '@platform/live/live-notice-log.port';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  liveChannel,
  liveNotice,
  livePendingNotice,
} from '@platform/persistence/drizzle/schemas/live.schema';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, asc, eq, gt, gte, inArray, lt, sql } from 'drizzle-orm';

interface AppendedRow extends Record<string, unknown> {
  readonly sequence: string;
  readonly topic: string;
  readonly ids: Record<string, string>;
}

interface ChangesRow extends Record<string, unknown> {
  readonly head: string;
  readonly kept: string;
  readonly notices: readonly Pick<ChangeNotice, 'topic' | 'ids'>[];
}

type PendingRow = Omit<HeldNotice, 'channel'> & { readonly channel: string };

const heldOf = (rows: readonly PendingRow[]): readonly HeldNotice[] =>
  rows.flatMap(({ channel, ...row }) =>
    isLiveChannel(channel) ? [{ ...row, channel }] : [],
  );

const byChannelOf = (
  held: readonly HeldNotice[],
): ReadonlyMap<LiveChannel, readonly HeldNotice[]> => {
  const byChannel = new Map<LiveChannel, HeldNotice[]>();

  for (const notice of held) {
    byChannel.set(notice.channel, [
      ...(byChannel.get(notice.channel) ?? []),
      notice,
    ]);
  }

  return byChannel;
};

@Injectable()
export class DrizzleLiveNoticeLog implements LiveNoticeLogPort {
  // The last waiting notice that a full sweep of left ones looked at, so that the next sweep goes on after it and notices that cannot be numbered do not hold up the ones behind them.
  #leftAfter = 0;

  constructor(
    private readonly context: DrizzleContext,
    @Inject(LOGGER) private readonly logger: LoggerPort,
  ) {}

  async hold(notices: readonly ChangeNotice[]): Promise<readonly HeldNotice[]> {
    if (notices.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .insert(livePendingNotice)
      .values(
        notices.map(({ channel, topic, ids }) => ({ channel, topic, ids })),
      )
      .returning({
        id: livePendingNotice.id,
        channel: livePendingNotice.channel,
        topic: livePendingNotice.topic,
        ids: livePendingNotice.ids,
      });

    return heldOf(rows);
  }

  async append(
    held: readonly HeldNotice[],
  ): Promise<readonly SequencedNotice[]> {
    const sequenced = await Promise.all(
      [...byChannelOf(held)].map(([channel, each]) =>
        this.numberedOrBare(channel, each),
      ),
    );

    return sequenced.flat();
  }

  async appendLeft(
    before: Date,
    limit: number,
  ): Promise<readonly SequencedNotice[]> {
    const left = await this.context.db
      .select({
        id: livePendingNotice.id,
        channel: livePendingNotice.channel,
        topic: livePendingNotice.topic,
        ids: livePendingNotice.ids,
      })
      .from(livePendingNotice)
      .where(
        and(
          lt(livePendingNotice.recordedAt, before),
          gt(livePendingNotice.id, this.#leftAfter),
        ),
      )
      .orderBy(asc(livePendingNotice.id))
      .limit(limit);

    this.#leftAfter =
      left.length === limit ? (left[left.length - 1]?.id ?? 0) : 0;

    const sequenced: SequencedNotice[] = [];

    for (const [channel, each] of byChannelOf(heldOf(left))) {
      sequenced.push(...(await this.numberedOrBare(channel, each)));
    }

    return sequenced;
  }

  async changes(
    channel: LiveChannel,
    since: number | null,
    topics: readonly string[],
    limit: number,
  ): Promise<ChannelChanges> {
    const from = since ?? 0;
    const result = await this.context.db.execute<ChangesRow>(sql`
      with head as (
        select coalesce(max(last_sequence), 0) as at from live_channel where channel = ${channel}
      ), after as (
        select live_notice.topic, live_notice.ids
        from live_notice, head
        where live_notice.channel = ${channel}
          and live_notice.sequence > ${from}
          and live_notice.sequence <= head.at
          and ${since}::bigint is not null
          and head.at - ${from} <= ${limit}
      )
      select
        (select at from head) as head,
        (select count(*) from after) as kept,
        (
          select coalesce(jsonb_agg(distinct jsonb_build_object('topic', topic, 'ids', ids)), '[]'::jsonb)
          from (
            select topic, ids from after
            union all
            select topic, ids from live_pending_notice where channel = ${channel}
          ) as told
          where topic = any(${sql.param([...topics])}::text[])
        ) as notices
    `);
    const row = firstOf(result.rows);
    const head = Number(row?.head ?? 0);
    const missed = head - from;

    return {
      head,
      complete:
        since !== null && missed >= 0 && Number(row?.kept ?? 0) === missed,
      notices: (row?.notices ?? []).map((each) => ({ channel, ...each })),
    };
  }

  async lastNumbered(
    from: Date | null,
    { leastMs, mostMs }: NumberedAgo,
    limit: number,
  ): Promise<LastNotices> {
    const now = await this.now();
    const before = new Date(now - leastMs);
    const rows = await this.context.db
      .select({
        channel: liveNotice.channel,
        topic: liveNotice.topic,
        ids: liveNotice.ids,
        sequence: liveNotice.sequence,
        recordedAt: liveNotice.recordedAt,
      })
      .from(liveNotice)
      .innerJoin(
        liveChannel,
        and(
          eq(liveChannel.channel, liveNotice.channel),
          eq(liveChannel.lastSequence, liveNotice.sequence),
        ),
      )
      .where(
        and(
          gte(
            liveNotice.recordedAt,
            new Date(Math.max(from?.getTime() ?? 0, now - mostMs)),
          ),
          lt(liveNotice.recordedAt, before),
        ),
      )
      .orderBy(asc(liveNotice.recordedAt))
      .limit(limit);

    return {
      notices: rows.flatMap(({ channel, topic, ids, sequence }) =>
        isLiveChannel(channel) ? [{ channel, topic, ids, sequence }] : [],
      ),
      upTo:
        rows.length < limit
          ? before
          : (rows[rows.length - 1]?.recordedAt ?? before),
    };
  }

  async logs(
    channels: readonly LiveChannel[],
    since: LivePositions,
    limit: number,
  ): Promise<ReadonlyMap<LiveChannel, ChannelLog>> {
    const logs = new Map<LiveChannel, ChannelLog>();

    if (channels.length === 0) {
      return logs;
    }

    const heads = await this.context.db
      .select({
        channel: liveChannel.channel,
        lastSequence: liveChannel.lastSequence,
      })
      .from(liveChannel)
      .where(inArray(liveChannel.channel, [...channels]));
    const headOf = new Map(
      heads.map((row) => [row.channel, row.lastSequence] as const),
    );

    for (const channel of channels) {
      const from = since.get(channel);
      const head = headOf.get(channel) ?? 0;

      if (from === undefined || from >= head) {
        logs.set(channel, { head, after: [] });
        continue;
      }

      const after = await this.context.db
        .select({
          sequence: liveNotice.sequence,
          topic: liveNotice.topic,
          ids: liveNotice.ids,
        })
        .from(liveNotice)
        .where(
          and(eq(liveNotice.channel, channel), gt(liveNotice.sequence, from)),
        )
        .orderBy(asc(liveNotice.sequence))
        .limit(limit);

      logs.set(channel, {
        head,
        after: after
          .filter((row) => row.sequence <= head)
          .map((row) => ({ channel, ...row })),
      });
    }

    return logs;
  }

  async prune(before: Date, limit: number): Promise<number> {
    const result = await this.context.db.execute(sql`
      delete from live_notice
      where (channel, sequence) in (
        select channel, sequence from live_notice
        where recorded_at < ${before.toISOString()}
        limit ${limit}
      )
    `);

    return result.rowCount ?? 0;
  }

  // The database stamps each notice, so its clock says how old one is.
  private async now(): Promise<number> {
    const result = await this.context.db.execute<{ readonly now: string }>(
      sql`select floor(extract(epoch from now()) * 1000)::bigint as now`,
    );

    return Number(result.rows[0].now);
  }

  private async numberedOrBare(
    channel: LiveChannel,
    held: readonly HeldNotice[],
  ): Promise<readonly SequencedNotice[]> {
    try {
      return await this.numbered(
        channel,
        held.map((notice) => notice.id),
      );
    } catch (error) {
      this.logger.warn({ err: error, channel }, 'Numbering live changes');
      return held.map(({ id: _id, ...notice }) => ({
        ...notice,
        sequence: null,
      }));
    }
  }

  // Takes the waiting rows before the channel's counter, always in that order, so two writers cannot deadlock.
  private async numbered(
    channel: LiveChannel,
    ids: readonly number[],
  ): Promise<readonly SequencedNotice[]> {
    const result = await this.context.db.execute<AppendedRow>(sql`
      with taken as (
        delete from live_pending_notice
        where channel = ${channel} and id = any(${sql.param([...ids])}::bigint[])
        returning id, topic, ids
      ), claimed as (
        insert into live_channel (channel, last_sequence)
        select ${channel}, count(*) from taken having count(*) > 0
        on conflict (channel) do update
          set last_sequence = live_channel.last_sequence + excluded.last_sequence
        returning last_sequence
      )
      insert into live_notice (channel, sequence, topic, ids)
      select
        ${channel},
        claimed.last_sequence - count(*) over () + row_number() over (order by taken.id),
        taken.topic,
        taken.ids
      from claimed, taken
      returning sequence, topic, ids
    `);

    return result.rows
      .map(({ sequence, topic, ids }) => ({
        channel,
        topic,
        ids,
        sequence: Number(sequence),
      }))
      .sort((a, b) => a.sequence - b.sequence);
  }
}
