import { createHash } from 'node:crypto';
import { extname, join } from 'node:path';

import { textAsRead } from '@integrations/domain/services/text-as-read';
import { holdsHtml } from '@integrations/infrastructure/webhooks/github.markdown';
import { inThread } from '@platform/threads/in-thread';
import { ThreadSlots } from '@platform/threads/thread-slots';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

const WORKER = join(__dirname, `markdown.worker${extname(__filename)}`);

interface ConversionLimits {
  readonly withinMs: number;
  readonly workingMs: number;
}

// Real descriptions and reviews of 65,000 characters, the most GitHub takes, need up to a quarter of a second of work, the start of the thread included.
const LIMITS: ConversionLimits = {
  withinMs: 10_000,
  // A thread that runs from source needs up to half a second to start.
  workingMs: extname(WORKER) === '.ts' ? 1_500 : 500,
};

const REMEMBERED = 500;

const SLOTS = new ThreadSlots(2);

class TooMuchWork extends Error {}

const digestOf = (text: string): string =>
  createHash('sha256').update(text).digest('base64');

/** Converts on a thread of its own, so that the control plane does its other work meanwhile. */
export class ThreadedGitHubMarkdown {
  // A description comes with every event of its pull request, so one that took too much work is not tried each time.
  private readonly tooMuch = new Set<string>();

  constructor(
    private readonly logger: LoggerPort,
    private readonly limits = LIMITS,
  ) {}

  async read(text: string): Promise<string> {
    return holdsHtml(text)
      ? textAsRead(text, await this.converted(text))
      : text;
  }

  private async converted(text: string): Promise<string | null> {
    const digest = digestOf(text);

    if (this.tooMuch.has(digest)) {
      return null;
    }

    try {
      return await this.inWorker(text);
    } catch (error) {
      if (error instanceof TooMuchWork) {
        this.remember(digest);
      }

      this.logger.warn(
        { err: error, characters: text.length },
        'A text from GitHub stays unconverted',
      );

      return null;
    }
  }

  private inWorker(text: string): Promise<string> {
    const { withinMs, workingMs } = this.limits;
    const late = () => new Error(`took longer than ${withinMs / 1000} seconds`);

    return SLOTS.within(Date.now() + withinMs, late, (within) =>
      inThread<string, string>(WORKER, text, {
        within,
        late,
        failed: (reason) => new Error(reason),
        working: {
          within: workingMs,
          over: () =>
            new TooMuchWork(`took more than ${workingMs / 1000} s of work`),
        },
      }),
    );
  }

  private remember(digest: string): void {
    if (this.tooMuch.size >= REMEMBERED) {
      this.tooMuch.clear();
    }

    this.tooMuch.add(digest);
  }
}
