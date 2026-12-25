export const WORKER_URL = '/sw.js';

export const registeredWorker = (): Promise<ServiceWorkerRegistration> =>
  navigator.serviceWorker.register(WORKER_URL);

export const keepAppShell = (): void => {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  void registeredWorker().catch(() => undefined);
};

export const askWorker = async (
  question: unknown,
  withinMs: number,
): Promise<unknown> => {
  if (!('serviceWorker' in navigator)) {
    return undefined;
  }

  const registration =
    await navigator.serviceWorker.getRegistration(WORKER_URL);
  const worker = registration?.active;

  if (!worker) {
    return undefined;
  }

  const channel = new MessageChannel();
  const answer = new Promise<unknown>((resolve) => {
    channel.port1.onmessage = ({ data }: MessageEvent<unknown>) =>
      resolve(data);
  });

  worker.postMessage(question, [channel.port2]);

  return Promise.race([
    answer,
    new Promise<undefined>((resolve) => {
      setTimeout(resolve, withinMs);
    }),
  ]);
};
