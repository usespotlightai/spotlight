import { describe, expect, it } from 'vitest';

import { windowTitleOf } from '@/lib/tab-title';

describe('windowTitleOf', () => {
  it('names the page and where it is', () => {
    expect(
      windowTitleOf({ title: 'Fix the login bug', within: 'Delivery' }, 'Acme'),
    ).toBe('Fix the login bug · Delivery');
  });

  it('names the workspace for a page at the top of it', () => {
    expect(windowTitleOf({ title: 'Inbox' }, 'Tidepool Labs')).toBe(
      'Inbox · Tidepool Labs',
    );
  });

  it('says a name once', () => {
    expect(windowTitleOf({ title: 'Acme', within: null }, 'Acme')).toBe('Acme');
  });

  it('names the workspace while the page has no name yet', () => {
    expect(windowTitleOf({ title: null }, 'Acme')).toBe('Acme');
  });

  it('names Spotlight before anything is known', () => {
    expect(windowTitleOf({ title: null }, undefined)).toBe('Spotlight');
  });
});
