import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { AgentToolRights } from '@work/domain/services/agent-tool-rights';
import { describe, expect, it } from 'vitest';

const allows = (given: readonly string[], tool: string): boolean =>
  AgentToolRights.allows(
    given.map((each) => Tool.of(each)),
    Tool.of(tool),
  );

describe('AgentToolRights', () => {
  it('gives an agent the tools its team named, one by one or all of an integration', () => {
    expect(allows(['sentry.get-issue'], 'sentry.get-issue')).toBe(true);
    expect(allows(['sentry'], 'sentry.get-issue')).toBe(true);
  });

  it('gives it no other tool', () => {
    expect(allows([], 'sentry.get-issue')).toBe(false);
    expect(allows(['sentry.get-issue'], 'sentry.resolve-issue')).toBe(false);
    expect(allows(['linear'], 'sentry.get-issue')).toBe(false);
    expect(allows(['pull-request'], 'pull-request')).toBe(false);
  });
});
