import { HappeningFacts } from '@integrations/domain/services/happening-facts';
import { describe, expect, it } from 'vitest';

describe('HappeningFacts', () => {
  const told = {
    state: 'raised' as const,
    correlationKeys: {
      branch: 'fix/retries',
      marks: [{ kind: 'slack.channel', value: 'C1' }],
    },
  };

  it('names the marks without the integration, and the branch', () => {
    expect(HappeningFacts.of(told)).toEqual({
      state: 'raised',
      channel: 'C1',
      branch: 'fix/retries',
    });
  });

  it('takes what the integration states in place of the marks', () => {
    expect(
      HappeningFacts.of({ ...told, facts: { repository: 'acme/api' } }),
    ).toEqual({ state: 'raised', repository: 'acme/api' });
  });
});
