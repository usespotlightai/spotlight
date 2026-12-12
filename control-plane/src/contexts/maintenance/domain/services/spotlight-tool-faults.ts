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

const PUSH_REFUSED =
  /\bprotected branch\b|\bpermission to \S+ denied\b|\bcould not read Username\b|\bAuthentication failed\b|\bThe requested URL returned error: (?:403|N)\b|\bnot allowed to push\b/i;

const GH_REFUSED =
  /\bgh auth login\b|\bnot logged in(?:to)?\b|\bGH_TOKEN\b|\bauthentication required\b|\bResource not accessible by integration\b|\bHTTP 403\b|\bmust have (?:push|write|admin) access\b/i;

const RULES: readonly FaultRule[] = [
  {
    fault: 'pull-request',
    command: /^gh pr (?:create|edit)\b/,
    error: GH_REFUSED,
  },
  { fault: 'pull-request', command: /^git push\b/, error: PUSH_REFUSED },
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

// Why patterns of two faults with Spotlight's own tools at one station have one cause: the station does not tell the agents to use them.
export const sharedFaultOf = (
  a: SpotlightToolFault,
  b: SpotlightToolFault,
): string =>
  a === b
    ? `Same fault: the runs do not ${FAULT_TEXTS[a].misses}`
    : 'Same fault: the runs do not use Spotlight’s GitHub tools';
