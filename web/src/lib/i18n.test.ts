import { describe, expect, it } from 'vitest';

import { t } from '@/lib/i18n';

describe('t', () => {
  it('puts the values into the message as they are', () => {
    expect(t('secrets.oidcTrust.createdBy', { name: '<b>A & B</b>' })).toBe(
      'Created by <b>A & B</b>',
    );
  });

  it('refuses a message without one of its values', () => {
    expect(() => t('secrets.oidcTrust.createdBy')).toThrow(
      'lacks one of its values',
    );
  });
});
