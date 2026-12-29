import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { EffectScopePort } from '@shared-kernel/application/ports/effect-scope.port';
import type { EffectsPort } from '@shared-kernel/application/ports/effects.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { performOnce } from '@shared-kernel/application/services/perform-once';
import { mayHaveActed } from '@shared-kernel/domain/services/may-have-acted';

const SERVICE_UNAVAILABLE = 503;

const didNothing = (error: unknown): error is UpstreamError =>
  error instanceof UpstreamLimitError ||
  (error instanceof UpstreamError && !mayHaveActed(error.status));

// The service did nothing, and takes the same words a little later.
const waits = (error: unknown): boolean =>
  error instanceof UpstreamLimitError ||
  (error instanceof UpstreamError && error.status === SERVICE_UNAVAILABLE);

/** Writes the words of an agent at a service once, however often the event that asks for them comes. */
export class SaysOnce {
  constructor(
    private readonly effects: EffectsPort,
    private readonly scope: EffectScopePort,
    private readonly log: LoggerPort,
  ) {}

  // Throws only what another try can mend.
  async say(
    said: Readonly<Record<string, string>>,
    chat: string | null,
    write: () => Promise<void>,
  ): Promise<void> {
    try {
      await this.once(said, chat, write);
    } catch (error) {
      if (waits(error)) {
        throw error;
      }

      this.log.warn(
        { err: error, chat, place: said['place'] },
        'Could not write what an agent says',
      );
    }
  }

  private async once(
    said: Readonly<Record<string, string>>,
    chat: string | null,
    write: () => Promise<void>,
  ): Promise<void> {
    const scope = this.scope.current();

    if (scope === null) {
      await write();

      return;
    }

    const performed = await performOnce<UpstreamError | null>(
      this.effects,
      { scope, key: null, request: { says: said } },
      async () => {
        try {
          await write();

          return null;
        } catch (error) {
          if (didNothing(error)) {
            return error;
          }

          throw error;
        }
      },
      (refusal) =>
        refusal ? { kind: 'releases' } : { kind: 'settles', stored: null },
    );

    if (performed.kind === 'performed' && performed.result) {
      throw performed.result;
    }

    if (performed.kind === 'may-have-taken-effect') {
      this.log.warn(
        { scope, chat, place: said['place'] },
        'An earlier try may already have written what an agent says, so Spotlight writes nothing',
      );
    }
  }
}
