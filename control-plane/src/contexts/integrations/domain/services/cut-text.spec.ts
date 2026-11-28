import { cutText } from '@integrations/domain/services/cut-text';
import { describe, expect, it } from 'vitest';

describe('cutText', () => {
  it('keeps a text that fits as it is', () => {
    expect(cutText('short', 40)).toBe('short');
  });

  it('cuts a longer text to the limit, saying so', () => {
    const cut = cutText('x'.repeat(100), 40);

    expect(cut.length).toBeLessThanOrEqual(40);
    expect(cut).toBe(`${'x'.repeat(11)}\n\n(Cut to fit 40 characters.)`);
  });

  it('never cuts a character in half', () => {
    const cut = cutText(`${'x'.repeat(8)}${'😀'.repeat(20)}`, 40);

    expect(cut).toBe(`${'x'.repeat(8)}😀\n\n(Cut to fit 40 characters.)`);
    expect(cut.length).toBe(39);
  });

  it('cuts to a limit shorter than its note without the note, so it never passes the limit', () => {
    expect(cutText('x'.repeat(100), 10)).toBe('x'.repeat(10));
    expect(cutText(`x${'😀'.repeat(10)}`, 4)).toBe('x😀');
    expect(cutText('x'.repeat(100), 0)).toBe('');
  });
});
