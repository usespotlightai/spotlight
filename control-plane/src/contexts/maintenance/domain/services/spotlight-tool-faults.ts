import { withoutHarnessTags } from '@maintenance/domain/value-objects/harness-tags';

// What a run fails to do through Spotlight's own tools when it calls another way, at a station whose config should tell it which to call.
export type SpotlightToolFault = 'pull-request' | 'github';

interface FailedCall {
  readonly tool: string;
  readonly command: string | null;
  readonly error: string | null;
}

interface FaultRule {
  readonly fault: SpotlightToolFault;
  readonly command: RegExp;
  readonly error: RegExp;
}

export const SHELL_TOOL = 'Bash';

const GH_SIGNED_OUT =
  /\bgh auth login\b|\bnot logged in(?:to)?\b|\bGH_TOKEN\b|\bauthentication required\b/i;

const GH_REFUSED =
  /\bgh auth login\b|\bnot logged in(?:to)?\b|\bGH_TOKEN\b|\bauthentication required\b|\bResource not accessible by integration\b|\bmust have (?:push|write|admin) access\b/i;

const RULES: readonly FaultRule[] = [
  {
    fault: 'pull-request',
    command: /^gh pr (?:create|edit)\b/,
    error: GH_REFUSED,
  },
  {
    fault: 'pull-request',
    command: /^spotlight handover\b/,
    error: /\bthe task has no pull request\b/,
  },
  { fault: 'github', command: /^gh\b/, error: GH_SIGNED_OUT },
];

const FAULT_TEXTS: Readonly<
  Record<
    SpotlightToolFault,
    { readonly instead: string; readonly misses: string }
  >
> = {
  'pull-request': {
    instead: 'spotlight tools call pull-request',
    misses: 'open the pull request through Spotlight',
  },
  github: {
    instead: 'Spotlight’s GitHub tools',
    misses: 'reach GitHub through Spotlight’s tools',
  },
};

// The fault a failing shell call shows when Spotlight's own tools do what it tried, or null for a call they do not replace.
export const spotlightToolFaultOf = (
  call: FailedCall,
): SpotlightToolFault | null => {
  const { tool, command, error } = call;

  if (tool !== SHELL_TOOL || command === null || error === null) {
    return null;
  }

  const said = withoutHarnessTags(error);

  return (
    RULES.find((rule) => rule.command.test(command) && rule.error.test(said))
      ?.fault ?? null
  );
};

// What the agents should call instead.
export const spotlightToolOf = (fault: SpotlightToolFault): string =>
  FAULT_TEXTS[fault].instead;

// Why patterns of one fault with Spotlight's own tools at one station have one cause, or null for two faults: each search asks for its own tool.
export const sharedFaultOf = (
  a: SpotlightToolFault,
  b: SpotlightToolFault,
): string | null =>
  a === b ? `Same fault: the runs do not ${FAULT_TEXTS[a].misses}` : null;
