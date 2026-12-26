import { failureOf } from '@platform/outbound/outbound-failure';
import type {
  ModelKeyChecksPort,
  ModelKeyVerdict,
} from '@secrets/application/ports/model-key-checks.port';
import type { ModelKey } from '@secrets/domain/value-objects/model-key.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

type Fetch = typeof globalThis.fetch;

const TIMEOUT_MS = 10_000;

const UNAUTHORIZED = 401;

const FORBIDDEN = 403;

const verdictOn = (answered: Response): ModelKeyVerdict => {
  if (answered.ok) {
    return 'accepted';
  }

  if (answered.status === UNAUTHORIZED) {
    return 'refused';
  }

  return answered.status === FORBIDDEN ? 'no-models' : 'unanswered';
};

// Asks the provider for its models, as the harnesses do. That runs no model.
export class HttpModelKeyChecks implements ModelKeyChecksPort {
  constructor(
    private readonly fetch: Fetch,
    private readonly logger: LoggerPort,
  ) {}

  async check({ provider, value }: ModelKey): Promise<ModelKeyVerdict> {
    const sent = provider.binding.inject(value);

    try {
      const answered = await this.fetch(`${provider.url}/v1/models`, {
        headers: {
          [sent.name]: sent.revealedValue(),
          ...(provider.id === 'anthropic'
            ? { 'anthropic-version': '2023-06-01' }
            : {}),
        },
        // A redirect would take the key to another host.
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

      await answered.body?.cancel();

      return verdictOn(answered);
    } catch (error) {
      this.logger.warn(
        { provider: provider.id, reason: failureOf(error) },
        'could not check a model key with its provider',
      );

      return 'unanswered';
    }
  }
}
