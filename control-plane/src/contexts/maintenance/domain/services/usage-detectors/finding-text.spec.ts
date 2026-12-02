import { unwrapped } from '@maintenance/domain/services/usage-detectors/finding-text';
import { describe, expect, it } from 'vitest';

describe('unwrapped', () => {
  it('drops the tag a harness wraps a tool error in, with its closing tag', () => {
    expect(
      unwrapped(
        '<tool_use_error>Error: No such tool available: bash.</tool_use_error>',
      ),
    ).toBe('Error: No such tool available: bash.');
  });

  it('drops an opening tag whose closing tag was cut off', () => {
    expect(
      unwrapped('<tool_use_error>Error: No such tool available: bash. Tool …'),
    ).toBe('Error: No such tool available: bash. Tool …');
  });

  it('drops nested wrappers and a wrapper with attributes', () => {
    expect(
      unwrapped('<result kind="x"><error>Not found</error></result>'),
    ).toBe('Not found');
  });

  it('keeps a tag inside the text', () => {
    expect(unwrapped('Type Array<string> is not assignable')).toBe(
      'Type Array<string> is not assignable',
    );
    expect(unwrapped('Error: <stdin> line 3')).toBe('Error: <stdin> line 3');
  });
});
