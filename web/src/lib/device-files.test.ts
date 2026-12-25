import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CHAT_DRAFTS_KEY } from '@/lib/chat-draft';
import {
  deviceFile,
  deviceFileState,
  filesArrived,
  forgetDeviceFilesOf,
  forgetOnDevice,
  forgetUnusedDeviceFiles,
  holdOnPage,
  keepOnDevice,
  uploadFromDevice,
  watchDeviceFiles,
} from '@/lib/device-files';
import { ownQueryCache } from '@/lib/query-cache';
import { sentWith } from '@/lib/request-failure';
import { unreachable } from '@/lib/saved-queue';

const DAY = 24 * 60 * 60 * 1000;
const writes = vi.hoisted(() => new Map<string, unknown>());
const saved = vi.hoisted(() => new Map<string, unknown>());
const storage = vi.hoisted(() => ({ answers: true, notes: true }));
const upload = vi.hoisted(() => vi.fn<(input: unknown) => Promise<void>>());

vi.mock('@/lib/upload-attachment', () => ({ uploadAttachment: upload }));
vi.mock('idb-keyval', () => ({
  createStore:
    () => async (_mode: string, work: (files: unknown) => Promise<unknown>) =>
      work({
        get: (id: string) => {
          const asked = { result: saved.get(id), onsuccess: () => {} };
          queueMicrotask(() => asked.onsuccess());
          return asked;
        },
        put: (value: unknown, id: string) => saved.set(id, value),
      }),
  promisifyRequest: async () => {
    if (!storage.notes) {
      throw new Error('quota');
    }
  },
  entries: async () => [...saved],
  get: async (id: string) => {
    if (!storage.answers) {
      throw new Error('storage');
    }
    return saved.get(id);
  },
  set: async (id: string, value: unknown) => void saved.set(id, value),
  delMany: async (ids: readonly string[]) => {
    for (const id of ids) {
      saved.delete(id);
    }
  },
  keys: async () => [...writes.keys()],
  getMany: async (ids: readonly string[]) => ids.map((id) => writes.get(id)),
  clear: async () => undefined,
}));

const shot = new File(['png'], 'shot.png', { type: 'image/png' });
const kept = async (id: string) =>
  keepOnDevice(id, { slug: 'acme', file: shot });

beforeEach(() => {
  vi.useRealTimers();
  saved.clear();
  writes.clear();
  storage.answers = true;
  storage.notes = true;
  upload.mockReset().mockResolvedValue(undefined);
  localStorage.clear();
  ownQueryCache('ada');
});

describe('a file on the device', () => {
  it('can be shown at once', async () => {
    const changed = vi.fn();
    const silence = watchDeviceFiles(changed);

    await expect(kept('file_1')).resolves.toBe(true);

    expect(deviceFile('file_1')).toBe(shot);
    expect(changed).toHaveBeenCalled();
    silence();
  });

  it('goes up under its own id as the person who added it', async () => {
    await kept('file_1');
    await uploadFromDevice(['file_1']);

    expect(upload).toHaveBeenCalledExactlyOnceWith({
      slug: 'acme',
      id: 'file_1',
      file: shot,
      sender: { headers: { 'Spotlight-User': 'ada' } },
    });
  });

  it('goes up once, also when the message and the composer ask together', async () => {
    await kept('file_1');
    await Promise.all([
      uploadFromDevice(['file_1']),
      uploadFromDevice(['file_1']),
    ]);
    await uploadFromDevice(['file_1']);

    expect(upload).toHaveBeenCalledOnce();
  });

  it('goes up again when the storage has dropped the unused upload by now', async () => {
    await kept('file_1');
    await uploadFromDevice(['file_1']);
    vi.useFakeTimers({ now: Date.now() + DAY, toFake: ['Date'] });
    await uploadFromDevice(['file_1']);

    expect(upload).toHaveBeenCalledTimes(2);
  });

  it('is never uploaded or shown for another person', async () => {
    await kept('file_1');
    ownQueryCache('bea');
    await kept('file_2');
    await uploadFromDevice(['file_1']);

    expect(upload).not.toHaveBeenCalled();
    expect(deviceFile('file_1')).toBeNull();
  });

  it('stays gone when it is removed during its upload', async () => {
    await kept('file_1');
    upload.mockImplementation(async () => forgetOnDevice(['file_1']));
    await uploadFromDevice(['file_1']);

    expect(saved.has('file_1')).toBe(false);
  });

  it('goes after a week when nothing sends it any more', async () => {
    await kept('file_1');
    await kept('file_2');
    await kept('file_3');
    writes.set('spotlight:inbox-writes:ada', [
      { write: { attachments: ['file_2'] } },
    ]);
    localStorage.setItem(`${CHAT_DRAFTS_KEY}.acme`, '{"id":"file_3"}');
    await forgetUnusedDeviceFiles();
    expect(saved.size).toBe(3);

    vi.useFakeTimers({ now: Date.now() + 8 * DAY, toFake: ['Date'] });
    await forgetUnusedDeviceFiles();
    expect([...saved.keys()]).toEqual(['file_2', 'file_3']);
  });

  it('stays while a page still shows it', async () => {
    const held: string[] = [];
    vi.stubGlobal('navigator', {
      locks: {
        request: async (name: string, _: unknown, work: () => unknown) => {
          held.push(name);
          await work();
          held.splice(held.indexOf(name), 1);
        },
        query: async () => ({ held: held.map((name) => ({ name })) }),
      },
    });
    saved.set('file_shown', {
      owner: 'ada',
      slug: 'acme',
      file: shot,
      keptAt: Date.now() - 8 * DAY,
      uploadedAt: null,
    });

    const release = holdOnPage('file_shown');
    await forgetUnusedDeviceFiles();
    expect(saved.has('file_shown')).toBe(true);

    release();
    await vi.waitFor(() => expect(held).toEqual([]));
    await forgetUnusedDeviceFiles();
    expect(saved.has('file_shown')).toBe(false);
    vi.unstubAllGlobals();
  });

  it('stays the same file when other files change, so its picture stays', async () => {
    await kept('file_1');
    const before = deviceFile('file_1');
    saved.set('file_1', {
      owner: 'ada',
      slug: 'acme',
      file: new File(['png'], 'shot.png'),
      keptAt: Date.now(),
      uploadedAt: null,
    });
    await kept('file_2');

    expect(deviceFile('file_1')).toBe(before);
  });

  it('goes when its person logs out, and the files of others stay', async () => {
    await kept('file_1');
    ownQueryCache('bea');
    await kept('file_2');
    await forgetDeviceFilesOf('bea');

    expect([...saved.keys()]).toEqual(['file_1']);
  });
});

describe('filesArrived', () => {
  const noConnection = () =>
    sentWith(new Error('offline'), { method: 'PUT', url: '/x', status: null });

  it('does not wait for the upload, and tells when it has ended', async () => {
    let land = () => {};
    upload.mockReturnValue(
      new Promise<void>((resolve) => {
        land = resolve;
      }),
    );
    await kept('file_1');

    await expect(filesArrived(['file_1', 'elsewhere'])).resolves.toBe(false);
    await vi.waitFor(() => expect(upload).toHaveBeenCalledOnce());

    const changed = vi.fn();
    const silence = watchDeviceFiles(changed);
    land();
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    silence();

    expect(deviceFileState('file_1')).toBe('uploaded');
    await expect(filesArrived(['file_1'])).resolves.toBe(true);
  });

  it('tries again by itself after a failure that can pass', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    upload.mockRejectedValueOnce(noConnection());
    await kept('file_again');

    await expect(uploadFromDevice(['file_again'])).rejects.toThrow('offline');
    expect(deviceFileState('file_again')).toBe('waiting');

    await vi.advanceTimersByTimeAsync(120_000);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(deviceFileState('file_again')).toBe('uploaded');
  });

  it('holds back what needs a file here while the storage does not answer, and nothing else', async () => {
    await kept('file_here');
    storage.answers = false;

    await expect(filesArrived(['elsewhere'])).resolves.toBe(true);
    await expect(filesArrived(['file_here'])).rejects.toSatisfy(unreachable);
  });

  it('counts as uploaded also when this device cannot note it', async () => {
    await kept('file_full');
    storage.notes = false;
    await uploadFromDevice(['file_full']);
    const [[id, file]] = [...saved].filter(([each]) => each === 'file_full');
    saved.set(id, { ...Object(file), uploadedAt: null });

    expect(deviceFileState('file_full')).toBe('uploaded');
    await expect(filesArrived(['file_full'])).resolves.toBe(true);
  });

  it('gives up after some tries when the storage keeps refusing the file', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    upload.mockRejectedValue(
      sentWith(new Error('Forbidden'), {
        method: 'PUT',
        url: '/x',
        status: 403,
      }),
    );
    await kept('file_forbidden');

    await expect(filesArrived(['file_forbidden'])).resolves.toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(deviceFileState('file_forbidden')).toBe('waiting');

    await vi.advanceTimersByTimeAsync(300_000);
    expect(upload).toHaveBeenCalledTimes(5);
    expect(deviceFileState('file_forbidden')).toBe('refused');
  });

  it('fails when the server refuses the file', async () => {
    upload.mockRejectedValue(
      sentWith(new Error('Too large'), {
        method: 'POST',
        url: '/x',
        status: 400,
      }),
    );
    await kept('file_refused');
    await expect(filesArrived(['file_refused'])).resolves.toBe(false);

    await vi.waitFor(() =>
      expect(deviceFileState('file_refused')).toBe('refused'),
    );
    await expect(filesArrived(['file_refused'])).rejects.toThrow('Too large');
  });
});
