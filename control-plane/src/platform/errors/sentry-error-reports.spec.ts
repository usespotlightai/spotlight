import { SentryErrorReports } from '@platform/errors/sentry-error-reports';
import { flush, init } from '@sentry/nestjs';
import { describe, expect, it } from 'vitest';

describe('SentryErrorReports', () => {
  it('still reports that something failed when the error itself cannot be read', async () => {
    const sent: unknown[] = [];
    init({
      dsn: 'https://key@sentry.invalid/1',
      defaultIntegrations: false,
      beforeSend: (event) => {
        sent.push({
          message: event.exception?.values?.[0]?.value,
          source: event.tags?.source,
        });
        return null;
      },
    });
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();

    new SentryErrorReports().report(proxy, { source: 'test.door' });
    await flush(1_000);

    expect(sent).toEqual([
      { message: 'An error that cannot be read', source: 'test.door' },
    ]);
  });
});
