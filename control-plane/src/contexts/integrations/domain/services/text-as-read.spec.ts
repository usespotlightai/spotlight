import { textAsRead } from '@integrations/domain/services/text-as-read';
import { describe, expect, it } from 'vitest';

describe('textAsRead', () => {
  it('passes a converted text on as Markdown', () => {
    expect(textAsRead('<b>Fix</b>', '**Fix**')).toBe('**Fix**');
  });

  it('keeps a text word for word where it could not be converted', () => {
    expect(textAsRead('<b>Fix</b>', null)).toBe('<b>Fix</b>');
  });

  it('leaves out a text that holds nothing to read', () => {
    expect(textAsRead('<!-- Say why -->', '')).toBe('');
  });
});
