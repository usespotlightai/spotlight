import { WORKER_URL } from '@/lib/service-worker';

const SHELL_URL = '/index.html';
const ENTRY = 'script[type="module"][src]';
const REFRESH_WAIT_MS = 15_000;

const REFRESH_SHELL = 'refresh-shell';

export const entryOf = (root: ParentNode): string | null =>
  root.querySelector(ENTRY)?.getAttribute('src') ?? null;

const servedEntry = async (): Promise<string | null> => {
  const response = await fetch(SHELL_URL, { cache: 'no-cache' });

  if (!response.ok) {
    return null;
  }

  return entryOf(
    new DOMParser().parseFromString(await response.text(), 'text/html'),
  );
};

export const newerBuildServed = async (
  running: string | null = entryOf(document),
): Promise<boolean> => {
  const served = await servedEntry();

  return running !== null && served !== null && served !== running;
};

const refreshedShell = async (): Promise<void> => {
  if (!('serviceWorker' in navigator)) {
    return;
  }

  const registration =
    await navigator.serviceWorker.getRegistration(WORKER_URL);
  const worker = registration?.active;

  if (!worker) {
    return;
  }

  const answer = new MessageChannel();
  const refreshed = new Promise<void>((resolve) => {
    answer.port1.onmessage = () => resolve();
  });

  worker.postMessage(REFRESH_SHELL, [answer.port2]);
  await Promise.race([
    refreshed,
    new Promise((resolve) => setTimeout(resolve, REFRESH_WAIT_MS)),
  ]);
  await registration.update().catch(() => undefined);
};

export const updateApp = async (target: Window = window): Promise<void> => {
  await refreshedShell().catch(() => undefined);
  target.location.reload();
};
