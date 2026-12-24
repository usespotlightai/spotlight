import { Inject, Injectable } from '@nestjs/common';
import {
  type ChangeNotice,
  type HeldNotice,
  messageOfNotice,
  type SequencedNotice,
} from '@platform/live/change-notices';
import { LIVE_FEED, type LiveFeedPort } from '@platform/live/live-feed.port';
import {
  LIVE_NOTICE_LOG,
  type LiveNoticeLogPort,
} from '@platform/live/live-notice-log.port';
import { LiveWrites } from '@platform/live/live-writes';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';

@Injectable()
export class LiveNotices {
  constructor(
    @Inject(LIVE_FEED) private readonly feed: LiveFeedPort,
    @Inject(LIVE_NOTICE_LOG) private readonly log: LiveNoticeLogPort,
    @Inject(LOGGER) private readonly logger: LoggerPort,
  ) {}

  hold(notices: readonly ChangeNotice[]): Promise<readonly HeldNotice[]> {
    return this.log.hold(notices);
  }

  publish(notices: readonly HeldNotice[]): void {
    if (notices.length === 0) {
      return;
    }

    LiveWrites.track(
      this.sequenced(notices).then((sequenced) => {
        this.told(sequenced);

        return sequenced;
      }),
    );
  }

  async publishLeft(before: Date, limit: number): Promise<number> {
    const sequenced = await this.log.appendLeft(before, limit);
    this.told(sequenced);

    return sequenced.length;
  }

  // A server can die after it numbered a change and before it told anyone. A browser that has the change passes over it, and one that missed some sees the gap and connects again. Gives the time up to which all are told.
  async tellAgain(from: Date, before: Date, limit: number): Promise<Date> {
    const last = await this.log.lastNumbered(from, before, limit);
    this.told(last);

    return last.length < limit
      ? before
      : (last[last.length - 1]?.recordedAt ?? before);
  }

  private told(sequenced: readonly SequencedNotice[]): void {
    for (const notice of sequenced) {
      try {
        this.feed.publish(notice.channel, messageOfNotice(notice));
      } catch (error) {
        this.logger.warn(
          { err: error, channel: notice.channel },
          'Publishing a live change',
        );
      }
    }
  }

  private async sequenced(
    notices: readonly HeldNotice[],
  ): Promise<readonly SequencedNotice[]> {
    try {
      return await this.log.append(notices);
    } catch (error) {
      this.logger.warn({ err: error }, 'Numbering live changes');
      return notices.map(({ id: _id, ...notice }) => ({
        ...notice,
        sequence: null,
      }));
    }
  }
}
