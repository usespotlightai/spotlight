import { extname } from 'node:path';
import { parentPort, Worker } from 'node:worker_threads';

const FROM_SOURCE_WITH = {
  execArgv: ['--import', './scripts/register.mjs'],
};

const MAX_HEAP_MB = 1024;

type Answer<O> =
  | { readonly kind: 'answered'; readonly value: O }
  | { readonly kind: 'failed'; readonly reason: string };

export interface ThreadRun {
  readonly within: number;
  readonly late: () => Error;
  readonly failed: (reason: string) => Error;
  /** The most processor time the thread may take. A busy machine makes work late, but does not make it more. */
  readonly working?: {
    readonly within: number;
    readonly over: () => Error;
  };
}

const LOOK_EVERY_MS = 50;

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const answerParent = <O>(work: () => O | Promise<O>): void => {
  void (async () => {
    try {
      parentPort?.postMessage({
        kind: 'answered',
        value: await work(),
      } satisfies Answer<O>);
    } catch (error) {
      parentPort?.postMessage({
        kind: 'failed',
        reason: reasonOf(error),
      } satisfies Answer<O>);
    }
  })();
};

export const inThread = <I, O>(
  file: string,
  input: I,
  run: ThreadRun,
): Promise<O> =>
  new Promise((resolve, reject) => {
    const worker = new Worker(file, {
      workerData: input,
      ...(extname(file) === '.ts' ? FROM_SOURCE_WITH : {}),
      resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB },
    });
    const { working } = run;
    const stop = (because: Error) => {
      stopTimers();
      void worker.terminate();
      reject(because);
    };
    const timer = setTimeout(() => stop(run.late()), run.within);
    const looking =
      working &&
      setInterval(() => {
        worker.cpuUsage().then(
          ({ user, system }) => {
            if ((user + system) / 1000 > working.within) {
              stop(working.over());
            }
          },
          // The thread ended meanwhile, and its end is heard below.
          () => undefined,
        );
      }, LOOK_EVERY_MS);
    const stopTimers = () => {
      clearTimeout(timer);
      clearInterval(looking);
    };

    worker.once('message', (answer: Answer<O>) => {
      stopTimers();
      void worker.terminate();

      if (answer.kind === 'answered') {
        resolve(answer.value);
      } else {
        reject(run.failed(answer.reason));
      }
    });
    worker.once('error', (error) => {
      stopTimers();
      reject(run.failed(reasonOf(error)));
    });
    worker.once('exit', (code) => {
      stopTimers();
      reject(run.failed(`its thread stopped with code ${code}`));
    });
  });
