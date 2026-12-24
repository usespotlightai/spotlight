import type {
  ChangeNotice,
  HeldNotice,
  SequencedNotice,
} from '@platform/live/change-notices';
import type { LiveChannel } from '@platform/live/live-feed.port';

export const LIVE_NOTICE_LOG = Symbol('LIVE_NOTICE_LOG');

export type LivePositions = ReadonlyMap<LiveChannel, number>;

export interface ChannelLog {
  readonly head: number;
  readonly after: readonly SequencedNotice[];
}

export interface ChannelChanges {
  readonly head: number;
  readonly complete: boolean;
  readonly notices: readonly ChangeNotice[];
}

export interface LiveNoticeLogPort {
  hold(notices: readonly ChangeNotice[]): Promise<readonly HeldNotice[]>;

  append(held: readonly HeldNotice[]): Promise<readonly SequencedNotice[]>;

  appendLeft(before: Date, limit: number): Promise<readonly SequencedNotice[]>;

  changes(
    channel: LiveChannel,
    since: number | null,
    topics: readonly string[],
    limit: number,
  ): Promise<ChannelChanges>;

  logs(
    channels: readonly LiveChannel[],
    since: LivePositions,
    limit: number,
  ): Promise<ReadonlyMap<LiveChannel, ChannelLog>>;

  prune(before: Date, limit: number): Promise<number>;
}
