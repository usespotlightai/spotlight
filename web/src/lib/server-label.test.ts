import { describe, expect, it } from 'vitest';

import { serverLabel } from '@/lib/server-label';

describe('serverLabel', () => {
  it('names the script that an interpreter runs', () => {
    expect(
      serverLabel({
        process: 'node',
        command: ['node', '/workspace/app/node_modules/.bin/vite'],
      }),
    ).toBe('vite');
  });

  it('skips the flags of the interpreter', () => {
    expect(
      serverLabel({
        process: 'python3',
        command: ['/usr/bin/python3', '-m', 'http.server', '8000'],
      }),
    ).toBe('http.server');
  });

  it('names the process when it is not an interpreter', () => {
    expect(
      serverLabel({
        process: 'postgres',
        command: ['postgres', '-D', '/data'],
      }),
    ).toBe('postgres');
  });

  it('names the process when the command is empty', () => {
    expect(serverLabel({ process: 'node', command: [] })).toBe('node');
  });
});
