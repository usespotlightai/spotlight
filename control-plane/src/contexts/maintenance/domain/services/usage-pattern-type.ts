import {
  type SpotlightToolFault,
  spotlightToolFaultOf,
} from '@maintenance/domain/services/spotlight-tool-faults';
import {
  type ConfigCause,
  configCauseTextOf,
} from '@maintenance/domain/value-objects/config-cause';
import { withoutHarnessTags } from '@maintenance/domain/value-objects/harness-tags';
import type { PatternType } from '@maintenance/domain/value-objects/pattern-type';
import {
  USAGE_DETECTOR_RULES,
  type UsageDetector,
} from '@maintenance/domain/value-objects/usage-detector';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

// A part of the station config that the evidence of a usage pattern names: then the config, not the code, causes it.
export type NamedConfigElement =
  | {
      readonly kind:
        | 'tool'
        | 'skill'
        | 'spotlight-command'
        | ConfigCause['kind'];
      readonly name: string;
    }
  | {
      readonly kind: 'spotlight-tool';
      readonly name: string;
      readonly fault: SpotlightToolFault;
    };

interface Named {
  readonly detector: UsageDetector;
  readonly subject: string | null;
  readonly configCause?: ConfigCause | null;
}

const SKILL_TOOL = 'Skill';

const MISSING_TOOL = /\bNo such tool available: ([^\s.,;]+)/;

const SHELL_TOOL = 'Bash';

const SPOTLIGHT_COMMAND = /^spotlight(?:\s|$)/;

// Spotlight failed or was not reached, rather than refused how it was called: the runner passes on the status of a failure, and only the reason of a refusal.
// Error kinds spell numbers as N, so a status reads "N Bad Gateway".
const SPOTLIGHT_FAILED: readonly RegExp[] = [
  /\b(?:N|\d{3}) (?:Unauthorized|Forbidden|Too Many Requests|Internal Server Error|Not Implemented|Bad Gateway|Service Unavailable|Gateway Timeout)\b/,
  /\breach Spotlight\b|\bdial tcp\b|\bconnection (?:refused|reset)\b|\bEOF\b|\bdeadline exceeded\b/,
  /\bnot this run's token\b|\bruns inside a Spotlight workspace\b|^panic: /,
];

const failedInSpotlight = (error: string): boolean =>
  SPOTLIGHT_FAILED.some((each) => each.test(error));

const textsOf = (subject: string): readonly (string | null)[] => {
  try {
    const parsed: unknown = JSON.parse(subject);

    return Array.isArray(parsed)
      ? parsed.map((each) => (typeof each === 'string' ? each : null))
      : [];
  } catch {
    return [];
  }
};

// The tool, command and error a tool call pattern names: a failing call keys all three, a retried one the first two.
export const toolCallOf = (
  detector: UsageDetector,
  subject: string,
): {
  readonly tool: string;
  readonly command: string | null;
  readonly error: string | null;
} | null => {
  const [tool, command = null, error = null] = textsOf(subject);

  if (!nonEmpty(tool)) {
    return null;
  }

  return {
    tool,
    command,
    error: detector === 'failing-tool-call' ? error : null,
  };
};

export const namedConfigElementOf = (
  finding: Named,
): NamedConfigElement | null => {
  const { detector, subject, configCause } = finding;

  if (configCause) {
    return { kind: configCause.kind, name: configCauseTextOf(configCause) };
  }

  if (USAGE_DETECTOR_RULES[detector].subject !== 'tool' || subject === null) {
    return null;
  }

  const call = toolCallOf(detector, subject);

  if (!call) {
    return null;
  }

  const missing =
    call.error === null
      ? null
      : MISSING_TOOL.exec(withoutHarnessTags(call.error));

  if (missing) {
    return { kind: 'tool', name: missing[1] };
  }

  // Spotlight refusing a call of its own CLI says how the station tells the agents to use it.
  if (
    call.tool === SHELL_TOOL &&
    call.command !== null &&
    SPOTLIGHT_COMMAND.test(call.command) &&
    call.error !== null &&
    !failedInSpotlight(withoutHarnessTags(call.error))
  ) {
    return { kind: 'spotlight-command', name: call.command };
  }

  const fault = spotlightToolFaultOf(call);

  // A call that Spotlight's own tools replace failed because the station did not tell the agents to use them.
  if (fault !== null && call.command !== null) {
    return { kind: 'spotlight-tool', name: call.command, fault };
  }

  // A path under .claude/skills names no skill of the station: the repository under work may have its own.
  return call.tool === SKILL_TOOL
    ? { kind: 'skill', name: call.command ?? call.tool }
    : null;
};

// The types a pattern of the detector can have: its own, and the station config when its evidence can name a part of it or its cause there.
export const usagePatternTypesOf = (
  detector: UsageDetector,
): readonly PatternType[] => {
  const { type } = USAGE_DETECTOR_RULES[detector];

  return type === 'codebase' ? [type, 'station'] : [type];
};

// A usage pattern whose evidence names a part of the station config is about that config, whatever its detector usually finds.
export const usagePatternTypeOf = (finding: Named): PatternType => {
  const { type } = USAGE_DETECTOR_RULES[finding.detector];

  return type === 'codebase' && namedConfigElementOf(finding) !== null
    ? 'station'
    : type;
};
