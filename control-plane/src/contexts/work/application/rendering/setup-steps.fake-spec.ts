import {
  listed,
  type SetupFacts,
  type SetupModelKey,
} from '@work/application/rendering/setup-steps';

export const CLAUDE_CODE_KEY: SetupModelKey = {
  harness: 'Claude Code',
  providers: ['Anthropic'],
};

export const OWN_HOSTS: SetupFacts = {
  runners: { platform: false, selfService: false },
  modelKey: CLAUDE_CODE_KEY,
};

// The setup list of a workspace that runs agents on its own hosts.
export const ownHostsList = (): string =>
  listed({ needsModelKey: false }, OWN_HOSTS);
