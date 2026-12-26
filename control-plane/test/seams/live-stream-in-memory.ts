// A log and a feed of live changes in memory, which the oracles of live streams answer, fail and delay by hand.
import type {
  ChangeNotice,
  HeldNotice,
  SequencedNotice,
} from '@platform/live/change-notices';
import { InMemoryLiveFeed } from '@platform/live/in-memory-live-feed';
import type {
  LiveChannel,
  LiveFeedPort,
  LiveListener,
  LiveMessage,
} from '@platform/live/live-feed.port';
import type {
  ChannelLog,
  LastNotices,
  LiveNoticeLogPort,
  LivePositions,
  NumberedAgo,
} from '@platform/live/live-notice-log.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

export const QUIET: LoggerPort = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

// Everything that waits on no one is done.
export const settled = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

interface Read {
  readonly channels: readonly LiveChannel[];
  readonly since: LivePositions;
  readonly limit: number;
  heads: ReadonlyMap<LiveChannel, number> | null;
  readonly resolve: (logs: ReadonlyMap<LiveChannel, ChannelLog>) => void;
  readonly reject: (error: Error) => void;
}

type Numbered = SequencedNotice & {
  readonly sequence: number;
  readonly at: number;
};

interface Waiting {
  readonly held: HeldNotice;
  readonly since: number;
}

// A change waits in it from the write on until it is numbered, by the server that made it or by the worker.
export class NoticeLog implements LiveNoticeLogPort {
  now = 0;
  // The channels on which it cannot number a change now.
  refused: readonly LiveChannel[] = [];
  // Whether the servers that ask for a number now have to wait for it.
  isSlow = false;
  readonly #heads = new Map<LiveChannel, number>();
  readonly #reads: Read[] = [];
  readonly #asked: (() => void)[] = [];
  #rows: Numbered[] = [];
  #waiting: Waiting[] = [];
  #ids = 0;

  async hold(notices: readonly ChangeNotice[]): Promise<readonly HeldNotice[]> {
    return notices.map((notice) => {
      this.#ids += 1;
      const held = { ...notice, id: this.#ids };
      this.#waiting.push({ held, since: this.now });

      return held;
    });
  }

  async append(
    held: readonly HeldNotice[],
  ): Promise<readonly SequencedNotice[]> {
    if (this.isSlow) {
      await new Promise<void>((resolve) => {
        this.#asked.push(resolve);
      });
    }

    return held.flatMap<SequencedNotice>(({ id, ...notice }) =>
      this.refused.includes(notice.channel)
        ? [{ ...notice, sequence: null }]
        : this.numbered(id),
    );
  }

  async appendLeft(
    before: Date,
    limit: number,
  ): Promise<readonly SequencedNotice[]> {
    return this.#waiting
      .filter(({ since }) => since < before.getTime())
      .slice(0, limit)
      .filter(({ held }) => !this.refused.includes(held.channel))
      .flatMap(({ held }) => this.numbered(held.id));
  }

  async lastNumbered(
    from: Date | null,
    { leastMs, mostMs }: NumberedAgo,
    limit: number,
  ): Promise<LastNotices> {
    const before = this.now - leastMs;
    const after = Math.max(from?.getTime() ?? 0, this.now - mostMs);
    const last = this.#rows
      .filter(
        ({ channel, sequence, at }) =>
          sequence === this.head(channel) && at >= after && at < before,
      )
      .slice(0, limit);

    return {
      notices: last.map(({ at: _at, ...notice }) => notice),
      upTo: new Date(
        last.length < limit ? before : (last[last.length - 1]?.at ?? before),
      ),
    };
  }

  changes(): never {
    throw new Error('Nothing here reads a list of changes');
  }

  isAskedToNumber(): boolean {
    return this.#asked.length > 0;
  }

  // The server that has waited longest gets its answer.
  number(): void {
    this.#asked.shift()?.();
  }

  logs(
    channels: readonly LiveChannel[],
    since: LivePositions,
    limit: number,
  ): Promise<ReadonlyMap<LiveChannel, ChannelLog>> {
    return new Promise((resolve, reject) => {
      this.#reads.push({
        channels,
        since,
        limit,
        heads: null,
        resolve,
        reject,
      });
    });
  }

  // A change is numbered once: whoever comes second finds that it waits no more.
  private numbered(id: number): readonly Numbered[] {
    const found = this.#waiting.find(({ held }) => held.id === id);

    if (!found) {
      return [];
    }

    const { id: _id, ...notice } = found.held;
    const row = {
      ...notice,
      sequence: this.head(notice.channel) + 1,
      at: this.now,
    };

    this.#waiting = this.#waiting.filter((each) => each !== found);
    this.#heads.set(notice.channel, row.sequence);
    this.#rows.push(row);

    return [row];
  }

  prune(): never {
    throw new Error('Nothing here sweeps the log');
  }

  head(channel: LiveChannel): number {
    return this.#heads.get(channel) ?? 0;
  }

  isAsked(): boolean {
    return this.#reads.length > 0;
  }

  // As the database does, it reads the last sequences first and the changes after that.
  answer(): void {
    const [read] = this.#reads;

    if (!this.isAsked()) {
      return;
    }

    if (read.heads === null) {
      read.heads = new Map(
        read.channels.map((channel) => [channel, this.head(channel)]),
      );
      return;
    }

    this.#reads.shift();
    read.resolve(
      new Map(
        [...read.heads].map(([channel, head]) => {
          const from = read.since.get(channel);

          return [
            channel,
            {
              head,
              after:
                from === undefined
                  ? []
                  : this.#rows
                      .filter(
                        (row) => row.channel === channel && row.sequence > from,
                      )
                      .slice(0, read.limit)
                      .filter(({ sequence }) => sequence <= head),
            },
          ];
        }),
      ),
    );
  }

  fail(): void {
    this.#reads.shift()?.reject(new Error('the database is gone'));
  }

  forget(which: (row: Numbered) => boolean = () => true): void {
    this.#rows = this.#rows.filter((row) => !which(row));
  }
}

// What becomes of a change on its way to the listeners.
export type Way = 'at once' | 'late' | 'twice' | 'lost';

export class SlowFeed implements LiveFeedPort {
  // Which way the changes of a channel go now. At once, unless it is said here.
  ways: Partial<Record<LiveChannel, Way>> = {};
  owesResync = false;
  readonly #inner = new InMemoryLiveFeed();
  #late: { readonly channel: LiveChannel; readonly message: LiveMessage }[] =
    [];

  publish(channel: LiveChannel, message: LiveMessage): void {
    switch (this.ways[channel] ?? 'at once') {
      case 'lost':
        this.owesResync = true;
        break;
      case 'late':
        this.#late.push({ channel, message });
        break;
      case 'twice':
        this.#inner.publish(channel, message);
        this.#inner.publish(channel, message);
        break;
      case 'at once':
        this.#inner.publish(channel, message);
        break;
    }
  }

  subscribe(
    channels: readonly LiveChannel[],
    listener: LiveListener,
  ): () => void {
    return this.#inner.subscribe(channels, listener);
  }

  async watched(): Promise<void> {
    return undefined;
  }

  isLate(): boolean {
    return this.#late.length > 0;
  }

  // The oldest late change arrives, on every channel it is on.
  arrive(): void {
    const [oldest] = this.#late;
    const isDue = ({ message }: { readonly message: LiveMessage }): boolean =>
      message.data.topic === oldest.message.data.topic;
    const due = this.#late.filter(isDue);

    this.#late = this.#late.filter((each) => !isDue(each));

    for (const { channel, message } of due) {
      this.#inner.publish(channel, message);
    }
  }

  resync(): void {
    this.owesResync = false;
    this.#inner.resync();
  }
}
