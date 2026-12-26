import { t } from '@/lib/i18n';

export type SavedWrite<Write> = {
  readonly write: Write;
  readonly sentBefore: boolean;
  readonly kept: boolean;
  readonly tab: string;
};

export interface WriteStorage<Write> {
  list(): Promise<readonly SavedWrite<Write>[]>;
  change(
    changed: (
      saved: readonly SavedWrite<Write>[],
    ) => readonly SavedWrite<Write>[],
  ): Promise<void>;
}

export type WriteNews<Write, Answer> =
  | { readonly type: 'saved'; readonly write: Write }
  | {
      readonly type: 'confirmed';
      readonly write: Write;
      readonly answer: Answer;
    }
  | { readonly type: 'kept'; readonly ids: readonly string[] }
  | {
      readonly type: 'refused';
      readonly write: Write;
      readonly reason: unknown;
      readonly tab: string;
    }
  | { readonly type: 'told'; readonly id: string }
  | { readonly type: 'opened' }
  | { readonly type: 'dropped'; readonly writes: readonly Write[] }
  | { readonly type: 'forgotten' };

export interface WriteChannel<Write, Answer> {
  tell(news: WriteNews<Write, Answer>): void;
  listen(heard: (news: WriteNews<Write, Answer>) => void): () => void;
}

export type WriteResult = 'confirmed' | 'kept';

type Drained<Write> =
  | { readonly type: 'stopped'; readonly by: unknown }
  | { readonly type: 'done'; readonly heldBack: readonly Write[] };

type Next<Write> =
  | { readonly type: 'send'; readonly saved: SavedWrite<Write> }
  | {
      readonly type: 'failed';
      readonly saved: SavedWrite<Write>;
      readonly reason: unknown;
    }
  | { readonly type: 'none' };

type Identified = { readonly id: string };

export type Sending = { readonly late: boolean; readonly mayWait: boolean };

type WriteQueueOptions<Write, Answer> = {
  readonly tab: string;
  readonly storage: WriteStorage<Write>;
  readonly channel: WriteChannel<Write, Answer>;
  readonly alone: (work: () => Promise<void>) => Promise<void>;
  readonly send: (write: Write, sending: Sending) => Promise<Answer>;
  // Resolves to false while a write cannot be sent yet. Others go ahead of it, except those that wait for it.
  readonly ready: (write: Write) => Promise<boolean>;
  readonly waitsFor: (later: Write, earlier: Write) => boolean;
  readonly unreachable: (error: unknown) => boolean;
  readonly refresh: (writes: readonly Write[]) => Promise<void>;
  readonly answered: (write: Write, answer: Answer) => void;
  readonly rebased: (later: Write, confirmed: Write, answer: Answer) => Write;
  readonly fallsWith: (later: Write, refused: Write) => boolean;
  readonly refusedLate: (write: Write, error: unknown) => void;
  readonly retryAfterMs: (failures: number) => number;
  readonly onReachable: (again: () => void) => () => void;
};

export interface WriteQueue<Write> {
  readonly put: (
    write: Write,
    options: {
      readonly mayWait: boolean;
      // An earlier try can have reached the server.
      readonly sentBefore?: boolean;
    },
  ) => Promise<WriteResult>;
  readonly unconfirmed: () => readonly Write[];
  readonly kept: () => readonly Write[];
  readonly watch: (watcher: () => void) => () => void;
  // Gives the writes that could not be sent.
  readonly flush: () => Promise<readonly Write[]>;
  readonly start: () => () => void;
  readonly forget: () => Promise<void>;
}

type Waiter = {
  readonly resolve: (result: WriteResult) => void;
  readonly reject: (reason: unknown) => void;
};

const CONFIRMED_KEPT = 100;
const TOLD_WITHIN_MS = 500;

const loggedOut = () => new Error(t('common.writeQueue.loggedOut'));

export const createWriteQueue = <Write extends Identified, Answer>(
  options: WriteQueueOptions<Write, Answer>,
): WriteQueue<Write> => {
  const { storage, channel, tab } = options;
  const watchers = new Set<() => void>();
  const waiters = new Map<string, Waiter>();
  const finished = new Set<string>();
  const storing = new Set<string>();
  const told = new Set<string>();
  let confirmed: readonly { readonly write: Write; readonly answer: Answer }[] =
    [];
  let landed: readonly Write[] = [];
  let saved: readonly Write[] = [];
  let direct: readonly Write[] = [];
  let outdated: readonly Write[] = [];
  let unconfirmed: readonly Write[] = [];
  let keptIds: ReadonlySet<string> = new Set();
  let kept: readonly Write[] = [];
  let failures = 0;
  let started = 0;
  let closed = false;
  const isClosed = () => closed;
  let refreshing = false;
  let retrying: ReturnType<typeof setTimeout> | undefined;

  const without = (writes: readonly Write[], gone: readonly Write[]) => {
    const ids = new Set(gone.map((each) => each.id));

    return writes.filter((each) => !ids.has(each.id));
  };

  const show = () => {
    unconfirmed = [...landed, ...saved, ...direct];
    kept = saved.filter((each) => keptIds.has(each.id));

    for (const watcher of watchers) {
      watcher();
    }
  };

  const retryLater = () => {
    clearTimeout(retrying);

    if (started > 0) {
      retrying = setTimeout(() => void flush(), options.retryAfterMs(failures));
      failures += 1;
    }
  };

  // A write stays on the screen until a read that began after its confirmation has ended.
  const refresh = async () => {
    if (refreshing) {
      return;
    }

    refreshing = true;

    try {
      while (landed.length > 0 || outdated.length > 0) {
        const covered = landed;
        const refused = outdated;

        await options.refresh([...covered, ...refused]);
        landed = without(landed, covered);
        outdated = without(outdated, refused);
        show();
      }

      if (saved.length === 0) {
        failures = 0;
      }
    } catch (error) {
      if (options.unreachable(error)) {
        retryLater();
      } else {
        landed = [];
        outdated = [];
        show();
      }
    } finally {
      refreshing = false;
    }
  };

  const settled = (id: string): Waiter | undefined => {
    const waiter = waiters.get(id);
    waiters.delete(id);

    return waiter;
  };

  const removed = (writes: readonly Write[]) => {
    for (const each of writes) {
      finished.add(each.id);
    }

    saved = without(saved, writes);
    direct = without(direct, writes);
  };

  const clear = () => {
    for (const id of waiters.keys()) {
      settled(id)?.resolve('kept');
    }

    landed = [];
    saved = [];
    outdated = [];
    show();
  };

  const heard = (news: WriteNews<Write, Answer>) => {
    switch (news.type) {
      case 'saved':
        if (!finished.has(news.write.id)) {
          saved = [...without(saved, [news.write]), news.write];
          show();
        }
        return;
      case 'kept':
        keptIds = new Set(news.ids);

        for (const id of news.ids) {
          settled(id)?.resolve('kept');
        }
        show();
        return;
      case 'confirmed':
        confirmed = [...confirmed, news].slice(-CONFIRMED_KEPT);
        removed([news.write]);
        landed = [...without(landed, [news.write]), news.write];
        settled(news.write.id)?.resolve('confirmed');
        show();
        void refresh();
        return;
      case 'refused': {
        const waiter = settled(news.write.id);

        if (waiter) {
          waiter.reject(news.reason);
        } else if (news.tab === tab) {
          options.refusedLate(news.write, news.reason);
        }

        if (news.tab === tab) {
          channel.tell({ type: 'told', id: news.write.id });
        }

        removed([news.write]);
        outdated = [...outdated, news.write];
        show();
        void refresh();
        return;
      }
      case 'told':
        told.add(news.id);
        return;
      case 'dropped':
        for (const each of news.writes) {
          settled(each.id)?.resolve('kept');
        }
        removed(news.writes);
        show();
        return;
      case 'opened':
        closed = false;
        return;
      case 'forgotten':
        closed = true;
        clear();
        void storage.change((all) => all.filter((each) => each.tab !== tab));
    }
  };

  const tell = (news: WriteNews<Write, Answer>) => {
    heard(news);
    channel.tell(news);
  };

  const rebasedNow = (write: Write): Write =>
    confirmed.reduce(
      (later, each) => options.rebased(later, each.write, each.answer),
      write,
    );

  const confirm = async (write: Write, answer: Answer) => {
    await storage.change((all) =>
      all
        .filter((each) => each.write.id !== write.id)
        .map((each) => ({
          ...each,
          write: options.rebased(each.write, write, answer),
        })),
    );
    options.answered(write, answer);
    tell({ type: 'confirmed', write, answer });
  };

  const refuse = async (
    { write, tab: from }: SavedWrite<Write>,
    reason: unknown,
  ) => {
    const fallen: Write[] = [];

    await storage.change((all) =>
      all.filter(({ write: each }) => {
        const falls = each.id !== write.id && options.fallsWith(each, write);

        if (falls) {
          fallen.push(each);
        }

        return !falls && each.id !== write.id;
      }),
    );

    tell({ type: 'refused', write, reason, tab: from });

    // The tab that made the write can be closed by now. Without its answer, this tab tells the person.
    if (from !== tab) {
      setTimeout(() => {
        if (!told.has(write.id)) {
          options.refusedLate(write, reason);
        }
      }, TOLD_WITHIN_MS);
    }

    if (fallen.length > 0) {
      tell({ type: 'dropped', writes: fallen });
    }
  };

  // Another tab sent these writes, and its news did not arrive.
  const settleElsewhere = (writes: readonly Write[]) => {
    const gone = writes.filter((each) => !finished.has(each.id));

    if (gone.length === 0) {
      return;
    }

    removed(gone);
    outdated = [...outdated, ...gone];

    for (const each of gone) {
      settled(each.id)?.resolve('kept');
    }

    show();
  };

  const nextOf = async (
    waiting: readonly SavedWrite<Write>[],
  ): Promise<Next<Write>> => {
    const heldBack: Write[] = [];

    for (const each of waiting) {
      const behind = heldBack.some((earlier) =>
        options.waitsFor(each.write, earlier),
      );

      try {
        if (!behind && (await options.ready(each.write))) {
          return { type: 'send', saved: each };
        }
      } catch (reason) {
        return { type: 'failed', saved: each, reason };
      }

      heldBack.push(each.write);
    }

    return { type: 'none' };
  };

  const keepAll = async (waiting: readonly SavedWrite<Write>[]) => {
    const ids = new Set(waiting.map((each) => each.write.id));

    if (waiting.some((each) => !each.kept)) {
      await storage.change((all) =>
        all.map((each) =>
          ids.has(each.write.id) ? { ...each, kept: true } : each,
        ),
      );
    }

    tell({ type: 'kept', ids: [...ids] });
  };

  // Sends the saved writes in order. Gives the failure that stopped it, or the writes that cannot go yet.
  const drained = async (): Promise<Drained<Write>> => {
    for (;;) {
      const known = saved.filter((each) => !storing.has(each.id));
      const waiting = await storage.list();

      const chosen = await nextOf(waiting);

      if (chosen.type === 'none') {
        const heldBack = waiting.map((each) => each.write);

        settleElsewhere(without(known, heldBack));

        if (heldBack.length > 0) {
          await keepAll(waiting);
        }

        return { type: 'done', heldBack };
      }

      if (chosen.type === 'failed') {
        if (options.unreachable(chosen.reason)) {
          await keepAll(waiting);
          return { type: 'stopped', by: chosen.reason };
        }

        await refuse(chosen.saved, chosen.reason);
        continue;
      }

      const write = rebasedNow(chosen.saved.write);
      const claimed: SavedWrite<Write>[] = [];

      await storage.change((all) =>
        all.map((each) => {
          if (each.write.id !== write.id) {
            return each;
          }

          claimed.push(each);
          return { ...each, write, sentBefore: true };
        }),
      );

      const next = claimed.at(-1);

      if (next === undefined) {
        continue;
      }

      try {
        const answer = await options.send(write, {
          late: next.sentBefore || next.kept || next.tab !== tab,
          mayWait: true,
        });
        await confirm(write, answer);
      } catch (error) {
        if (options.unreachable(error)) {
          await keepAll(waiting);
          return { type: 'stopped', by: error };
        }

        await refuse({ ...next, write }, error);
      }
    }
  };

  const flush = async (): Promise<readonly Write[]> => {
    clearTimeout(retrying);

    try {
      await options.alone(async () => {
        if ((await drained()).type === 'stopped') {
          retryLater();
        }
      });
    } catch {
      // The turn did not come in time, so the next try is a late one.
      await storage.change((all) =>
        all.map((each) => (each.tab === tab ? { ...each, kept: true } : each)),
      );
      tell({
        type: 'kept',
        ids: (await storage.list())
          .filter((each) => each.kept)
          .map((each) => each.write.id),
      });

      for (const id of waiters.keys()) {
        settled(id)?.resolve('kept');
      }

      retryLater();
    }

    void refresh();
    return (await storage.list()).map((each) => each.write);
  };

  const sentNow = async (write: Write): Promise<WriteResult> => {
    direct = [...direct, write];
    show();

    try {
      await options.alone(async () => {
        const before = await drained();

        if (before.type === 'stopped') {
          retryLater();
          throw before.by;
        }

        if (before.heldBack.some((each) => options.waitsFor(write, each))) {
          throw new Error(t('common.writeQueue.waitingForFilesError'));
        }

        const now = rebasedNow(write);
        const answer = await options.send(now, {
          late: false,
          mayWait: false,
        });
        await confirm(now, answer);
      });
    } catch (error) {
      direct = without(direct, [write]);
      outdated = [...outdated, write];
      show();
      void refresh();
      throw error;
    }

    return 'confirmed';
  };

  const restore = async () => {
    const stored = await storage.list();
    const all = stored.map((each) => each.write);
    const listed = new Set(all.map((each) => each.id));

    saved = [
      ...all.filter((each) => !finished.has(each.id)),
      ...saved.filter((each) => storing.has(each.id) && !listed.has(each.id)),
    ];

    keptIds = new Set([
      ...keptIds,
      ...stored.filter((each) => each.kept).map((each) => each.write.id),
    ]);

    for (const id of waiters.keys()) {
      if (!listed.has(id) && !storing.has(id)) {
        settled(id)?.resolve('kept');
      }
    }

    show();
  };

  return {
    put: async (write, { mayWait, sentBefore = false }) => {
      if (isClosed()) {
        throw loggedOut();
      }

      if (!mayWait) {
        return sentNow(write);
      }

      saved = [...saved, write];
      show();

      const result = new Promise<WriteResult>((resolve, reject) => {
        waiters.set(write.id, { resolve, reject });
      });

      storing.add(write.id);
      await storage.change((all) => [
        ...all,
        { write, sentBefore, kept: false, tab },
      ]);
      storing.delete(write.id);

      if (isClosed()) {
        await storage.change((all) =>
          all.filter((each) => each.write.id !== write.id),
        );
        removed([write]);
        waiters.delete(write.id);
        show();
        throw loggedOut();
      }

      channel.tell({ type: 'saved', write });
      void flush();

      return result;
    },

    unconfirmed: () => unconfirmed,
    kept: () => kept,

    watch: (watcher) => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },

    flush,

    start: () => {
      started += 1;
      closed = false;
      channel.tell({ type: 'opened' });
      const silence = channel.listen(heard);
      const settle = options.onReachable(() => void flush());

      void restore().then(flush);

      return () => {
        started -= 1;
        silence();
        settle();
        clearTimeout(retrying);
      };
    },

    forget: async () => {
      closed = true;
      await storage.change(() => []);
      tell({ type: 'forgotten' });
    },
  };
};
