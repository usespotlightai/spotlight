import { describe, expect, it } from 'vitest';

import { t } from '@/lib/i18n';

describe('t', () => {
  it('puts the values into the message as they are', () => {
    expect(t('members.members.invitedBy', { name: '<b>A & B</b>' })).toBe(
      'Invited by <b>A & B</b>',
    );
  });

  it('refuses a message without one of its values', () => {
    expect(() => t('members.members.invitedBy')).toThrow(
      'lacks one of its values',
    );
  });
});
