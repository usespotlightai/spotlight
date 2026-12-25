import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { ConnectionAsked } from '@work/application/rendering/connection-asked';
import { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import { describe, expect, it } from 'vitest';

const MISSING = {
  integration: 'linear',
  integrationName: 'Linear',
  personId: 'user_1',
  because: 'new-host' as const,
  host: 'files.example.com',
};

const declared = DeclaredTool.of({
  readOnly: false,
  tool: Tool.of('linear.comment'),
  description: 'Comment on the issue.',
  inputs: [],
});

describe('ConnectionAsked', () => {
  it('asks the person to connect again, and names the host they have not agreed to', () => {
    expect(ConnectionAsked.body(declared, MISSING)).toBe(
      [
        'I need to use `linear.comment`, which acts as you in Linear, and Linear was changed and now also uses files.example.com, which you have not agreed to.',
        'Connect Linear again to allow it and I will carry on. Nothing has been sent there.',
      ].join('\n\n'),
    );
  });

  it('tells the run which host waits, and that the other ones still work', () => {
    expect(ConnectionAsked.denial(MISSING)).toBe(
      'Linear now also uses files.example.com. The person who started this task has not agreed to that host, so nothing was sent there. Its other hosts still work',
    );
  });
});
