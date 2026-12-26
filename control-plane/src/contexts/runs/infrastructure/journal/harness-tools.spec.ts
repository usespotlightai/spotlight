import { HarnessToolNames } from '@runs/infrastructure/journal/harness-tools';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { describe, expect, it } from 'vitest';

describe('HarnessToolNames', () => {
  const names = new HarnessToolNames();

  it('names the server and tool a permission asks for', () => {
    expect(names.toolFor('mcp__linear__create_issue', 'other')).toEqual({
      server: 'linear',
      tool: 'create_issue',
    });
  });

  it('never reads a server out of a command a permission asks to run', () => {
    expect(names.toolFor('mcp__linear__create_issue', 'execute')).toBeNull();
  });

  it('names no server in a title of many parts that goes on after a blank quickly', () => {
    const parts = 'mcp__a__'.repeat(40_000);

    expect(
      cpuMsOf(() => {
        expect(names.toolFor(`${parts} b`, 'other')).toBeNull();
        expect(names.toolFor(`${parts}b`, 'other')).toMatchObject({
          server: 'a',
        });
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
