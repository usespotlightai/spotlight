import {
  counted,
  unwrapped,
} from '@maintenance/domain/services/usage-detectors/finding-text';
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

  it('drops the harness wrapper with attributes, one level only', () => {
    expect(
      unwrapped(
        '<tool_use_error kind="x"><error>Not found</error></tool_use_error>',
      ),
    ).toBe('<error>Not found</error>');
  });

  it('keeps any other tag that opens the text', () => {
    expect(unwrapped('<html><body>502 Bad Gateway</body></html>')).toBe(
      '<html><body>502 Bad Gateway</body></html>',
    );
    expect(unwrapped('<Foo> is not defined')).toBe('<Foo> is not defined');
  });

  it('keeps a tag inside the text', () => {
    expect(unwrapped('Type Array<string> is not assignable')).toBe(
      'Type Array<string> is not assignable',
    );
    expect(unwrapped('Error: <stdin> line 3')).toBe('Error: <stdin> line 3');
  });
});

describe('a count in the text of maintenance', () => {
  it('names one thing in the singular', () => {
    expect(counted(1, 'task', 'tasks')).toBe('1 task');
  });

  it('names none or several things in the plural', () => {
    expect([counted(0, 'run', 'runs'), counted(3, 'run', 'runs')]).toEqual([
      '0 runs',
      '3 runs',
    ]);
  });
});
