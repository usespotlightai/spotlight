import {
  createStore,
  delMany,
  entries,
  get,
  getMany,
  keys,
  promisifyRequest,
  set,
} from 'idb-keyval';

import { CHAT_DRAFTS_KEY, UPLOAD_MAX_AGE_MS } from '@/lib/chat-draft';
import { onQueryCacheOwnerChange, queryCacheOwner } from '@/lib/query-cache';
import { isRecord } from '@/lib/record';
import { sentWith } from '@/lib/request-failure';
import {
  isSavedWrites,
  isStorageRefusal,
  retryAfterMs,
  sentBy,
  unreachable,
  whenReachable,
  within,
} from '@/lib/saved-queue';
import { uploadAttachment } from '@/lib/upload-attachment';

type DeviceFile = {
  readonly owner: string;
  readonly slug: string;
  readonly file: File;
  readonly keptAt: number;
  readonly uploadedAt: number | null;
};

type Held = ReadonlyMap<string, Pick<DeviceFile, 'file' | 'uploadedAt'>>;

export type DeviceFileState =
  | 'loading'
  | 'missing'
  | 'waiting'
  | 'uploaded'
  | 'refused';

const STORAGE_TRIES = 5;
const KEPT_WITHIN_MS = 15_000;
const UNUSED_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

const store = createStore('spotlight-device-files', 'files');
const channel =
  typeof BroadcastChannel === 'undefined'
    ? null
    : new BroadcastChannel('spotlight:device-files');
const watchers = new Set<() => void>();
const running = new Map<string, Promise<void>>();
const retries = new Map<string, ReturnType<typeof setTimeout>>();
const failures = new Map<string, number>();
const storageRefusals = new Map<string, number>();
const uploadedNow = new Map<string, number>();
const refusals = new Map<string, unknown>();

let held: Held | null = null;
let retriesWhenReachable = false;

// Tells that a file waits here when the storage that holds it does not answer.
const mark = (id: string) => `spotlight:device-file:${id}`;

const isMarked = (id: string): boolean => {
  try {
    return localStorage.getItem(mark(id)) !== null;
  } catch {
    return false;
  }
};

const uploadedAtOf = (
  id: string,
  { uploadedAt }: Pick<DeviceFile, 'uploadedAt'>,
): number | null => uploadedNow.get(id) ?? uploadedAt;

const tell = () => {
  for (const watcher of watchers) {
    watcher();
  }
};

const read = async (): Promise<void> => {
  try {
    const all = await within(entries<string, DeviceFile>(store));
    const before = held;

    held = new Map(
      all
        .filter(([, each]) => each.owner === queryCacheOwner())
        .map(([id, { file, uploadedAt }]) => [
          id,
          // Each read makes a new file, and a new file would load its picture again.
          { file: before?.get(id)?.file ?? file, uploadedAt },
        ]),
    );
  } catch {
    return;
  }

  tell();
};

channel?.addEventListener('message', () => void read());
onQueryCacheOwnerChange(() => void read());

const changed = async (): Promise<void> => {
  channel?.postMessage(null);
  await read();
};

const forget = async (ids: readonly string[]): Promise<void> => {
  if (ids.length === 0) {
    return;
  }

  try {
    await within(delMany([...ids], store));

    for (const id of ids) {
      localStorage.removeItem(mark(id));
    }

    await changed();
  } catch {
    return;
  }
};

export const deviceFile = (id: string): File | null =>
  held?.get(id)?.file ?? null;

export const deviceFileState = (id: string): DeviceFileState => {
  if (refusals.has(id)) {
    return 'refused';
  }

  if (held === null) {
    return 'loading';
  }

  const file = held.get(id);

  if (file === undefined) {
    return 'missing';
  }

  return uploadedAtOf(id, file) === null ? 'waiting' : 'uploaded';
};

export const watchDeviceFiles = (watcher: () => void): (() => void) => {
  if (held === null) {
    void read();
  }

  watchers.add(watcher);
  return () => watchers.delete(watcher);
};

// Resolves to whether the file is stored: a full or blocked browser storage cannot take it.
export const keepOnDevice = async (
  id: string,
  { slug, file }: { readonly slug: string; readonly file: File },
): Promise<boolean> => {
  const owner = queryCacheOwner();

  if (owner === null) {
    return false;
  }

  const kept: DeviceFile = {
    owner,
    slug,
    file,
    keptAt: Date.now(),
    uploadedAt: null,
  };

  try {
    await within(set(id, kept, store), KEPT_WITHIN_MS);
    localStorage.setItem(mark(id), '');
  } catch {
    return false;
  }

  await changed();
  return true;
};

const stillToUpload = async (id: string): Promise<DeviceFile | null> => {
  let kept: DeviceFile | undefined;

  try {
    kept = await within(get<DeviceFile>(id, store));
  } catch (error) {
    if (!isMarked(id)) {
      return null;
    }

    throw sentWith(error, {
      method: 'GET',
      url: '/device-files',
      status: null,
    });
  }

  if (kept === undefined || kept.owner !== queryCacheOwner()) {
    return null;
  }

  const uploadedAt = uploadedAtOf(id, kept);

  return uploadedAt !== null && Date.now() - uploadedAt <= UPLOAD_MAX_AGE_MS
    ? null
    : kept;
};

// The file can be removed during its upload, and must not come back.
const noteUploaded = async (id: string): Promise<void> => {
  await store('readwrite', async (files) => {
    const asked: IDBRequest<unknown> = files.get(id);

    asked.onsuccess = () => {
      const kept = asked.result;

      if (isRecord(kept)) {
        files.put({ ...kept, uploadedAt: Date.now() }, id);
      }
    };

    return promisifyRequest(files.transaction);
  });
};

const attempt = async (id: string): Promise<void> => {
  const kept = await stillToUpload(id);

  if (kept === null) {
    return;
  }

  const { slug, file, owner } = kept;
  await uploadAttachment({ slug, id, file, sender: sentBy(owner) });

  try {
    await within(noteUploaded(id));
  } catch {
    // The server has the file, also when this device cannot note it.
    uploadedNow.set(id, Date.now());
  }
};

// Two tabs must not upload the same file at the same time.
const inTurn = async (id: string): Promise<void> => {
  if ('locks' in navigator) {
    await navigator.locks.request(`spotlight:device-file:${id}`, async () =>
      attempt(id),
    );
  } else {
    await attempt(id);
  }
};

const retryLater = (id: string) => {
  const failed = failures.get(id) ?? 0;

  failures.set(id, failed + 1);
  retries.set(
    id,
    setTimeout(() => startUpload(id), retryAfterMs(failed)),
  );

  if (!retriesWhenReachable) {
    retriesWhenReachable = true;
    whenReachable(() => {
      for (const each of retries.keys()) {
        startUpload(each);
      }
    });
  }
};

const canPass = (id: string, error: unknown): boolean => {
  if (!isStorageRefusal(error)) {
    return unreachable(error);
  }

  const tries = (storageRefusals.get(id) ?? 0) + 1;
  storageRefusals.set(id, tries);

  return tries < STORAGE_TRIES;
};

const uploadOnce = async (id: string): Promise<void> => {
  try {
    await inTurn(id);
    failures.delete(id);
    await changed();
  } catch (error) {
    if (canPass(id, error)) {
      retryLater(id);
    } else {
      refusals.set(id, error);
      tell();
    }

    throw error;
  }
};

const uploaded = async (id: string): Promise<void> => {
  const now = running.get(id);

  if (now) {
    return now;
  }

  clearTimeout(retries.get(id));
  retries.delete(id);

  const upload = uploadOnce(id).finally(() => running.delete(id));
  running.set(id, upload);

  return upload;
};

export const startUpload = (id: string): void => {
  void uploaded(id).catch(() => undefined);
};

// Without the files on the server, what needs them must wait. This starts their uploads and does not wait for them.
export const filesArrived = async (
  ids: readonly string[],
): Promise<boolean> => {
  const refused = ids.find((id) => refusals.has(id));

  if (refused !== undefined) {
    throw refusals.get(refused);
  }

  const files = await Promise.all(ids.map(stillToUpload));
  const waiting = ids.filter((_, at) => files[at] !== null);

  waiting.forEach(startUpload);
  return waiting.length === 0;
};

export const uploadFromDevice = async (
  ids: readonly string[],
): Promise<void> => {
  await Promise.all(
    ids.map(async (id) => {
      if ((await stillToUpload(id)) !== null) {
        await uploaded(id);
      }
    }),
  );
};

export const forgetOnDevice = async (ids: readonly string[]): Promise<void> =>
  forget(ids.filter((id) => held?.has(id)));

export const forgetDeviceFilesOf = async (
  owner: string | null,
): Promise<void> => {
  try {
    const all = await within(entries<string, DeviceFile>(store));

    await forget(
      all.filter(([, each]) => each.owner === owner).map(([id]) => id),
    );
  } catch {
    return;
  }
};

const USED = 'spotlight:device-file-used:';

// Tells the other tabs that this page still shows the file. Gives the end of that.
export const holdOnPage = (id: string): (() => void) => {
  if (!('locks' in navigator)) {
    return () => undefined;
  }

  const ended = new AbortController();

  void navigator.locks
    .request(
      `${USED}${id}`,
      { mode: 'shared' },
      async () =>
        new Promise<void>((resolve) => {
          if (ended.signal.aborted) {
            resolve();
          }

          ended.signal.addEventListener('abort', () => resolve());
        }),
    )
    .catch(() => undefined);

  return () => ended.abort();
};

const usedOnPages = async (): Promise<ReadonlySet<string>> => {
  const locks = 'locks' in navigator ? await navigator.locks.query() : {};

  return new Set(
    (locks.held ?? []).flatMap(({ name = '' }) =>
      name.startsWith(USED) ? [name.slice(USED.length)] : [],
    ),
  );
};

const neededFiles = async (): Promise<(id: string) => boolean> => {
  const writes = (await within(keys())).filter(isSavedWrites);
  const drafts = Object.entries(localStorage).filter(([key]) =>
    key.startsWith(CHAT_DRAFTS_KEY),
  );

  const needs = JSON.stringify([await within(getMany(writes)), drafts]);

  const used = await usedOnPages();

  return (id) => used.has(id) || needs.includes(id);
};

// A closed page can leave a file behind that nothing sends any more.
export const forgetUnusedDeviceFiles = async (): Promise<void> => {
  try {
    const all = await within(entries<string, DeviceFile>(store));
    const old = all.filter(
      ([, each]) => Date.now() - each.keptAt > UNUSED_AFTER_MS,
    );

    if (old.length > 0) {
      const isNeeded = await neededFiles();

      await forget(old.map(([id]) => id).filter((id) => !isNeeded(id)));
    }
  } catch {
    return;
  }
};
