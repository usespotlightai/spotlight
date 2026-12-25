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

// The last notice of a channel, which always has a number.
interface LastNotice extends ChangeNotice {
  readonly sequence: number;
}

export interface LastNotices {
  readonly notices: readonly LastNotice[];
  // Everything numbered before this is read.
  readonly upTo: Date;
}

// How long ago a notice was numbered, by the clock of the log.
export interface NumberedAgo {
  readonly leastMs: number;
  readonly mostMs: number;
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

  // The last notice of each channel, where it was numbered in that time and not before "from", the oldest first.
  lastNumbered(
    from: Date | null,
    ago: NumberedAgo,
    limit: number,
  ): Promise<LastNotices>;

  logs(
    channels: readonly LiveChannel[],
    since: LivePositions,
    limit: number,
  ): Promise<ReadonlyMap<LiveChannel, ChannelLog>>;

  prune(before: Date, limit: number): Promise<number>;
}
