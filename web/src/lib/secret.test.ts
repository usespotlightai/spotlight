import { describe, expect, it } from 'vitest';

import { secretNote, type WorkspaceSecret } from '@/lib/secret';

const SECRET: WorkspaceSecret = {
  name: 'LINEAR_API_KEY',
  hosts: ['api.linear.app', 'linear.app'],
  sandbox: 'stand-in',
  valueOrigin: 'terraform',
  valueSetAt: null,
  settable: false,
  reach: { usedByRuns: true, deliverable: true },
};

describe('secretNote', () => {
  const rows = (secret: Partial<WorkspaceSecret>) =>
    secretNote({ ...SECRET, ...secret }).rows;

  it('names the hosts, and how to change a value that Terraform sets', () => {
    expect(rows({})).toEqual([
      ['Hosts', 'api.linear.app, linear.app'],
      ['Value', 'Change value_wo_version in Terraform'],
    ]);
  });

  it('says what a missing value means', () => {
    expect(rows({ hosts: [], valueOrigin: 'awaiting' })).toEqual([
      ['Hosts', 'None'],
      ['Value', 'Missing, so runs that need it fail'],
    ]);
  });

  it('says when a value was set, and that the sandbox may get it', () => {
    expect(
      rows({
        valueOrigin: 'spotlight',
        valueSetAt: new Date().toISOString(),
        sandbox: 'env',
      }),
    ).toEqual([
      ['Hosts', 'api.linear.app, linear.app'],
      ['Value', 'Set just now'],
      ['Sandbox', 'Harness profiles can expose the value'],
    ]);
  });
});
