import { describe, expect, it } from 'vitest';

import { parseCeiling, rightsOver } from '@/lib/agent-settings';
import { AGENT_SETTINGS } from '@/mocks/world/agent-settings';

const inApp = { ...AGENT_SETTINGS, fromTerraform: false };

describe('parseCeiling', () => {
  it('takes whole dollars', () => {
    expect(parseCeiling('50')).toBe(50);
  });

  it.each(['', '0', '-5', '1.5', '1e3', 'ten'])('refuses "%s"', (value) => {
    expect(parseCeiling(value)).toBeNull();
  });
});

describe('rightsOver', () => {
  it('lets only an admin change what the agent can reach and spend', () => {
    expect(rightsOver(inApp, true)).toEqual({ describe: true, limit: true });
    expect(rightsOver(inApp, false)).toEqual({ describe: true, limit: false });
  });

  it('leaves an agent from Terraform to Terraform', () => {
    expect(rightsOver({ ...inApp, fromTerraform: true }, true)).toEqual({
      describe: false,
      limit: false,
    });
  });
});
