import { withoutHarnessTags } from '@maintenance/domain/value-objects/harness-tags';
import type { PatternType } from '@maintenance/domain/value-objects/pattern-type';
import {
  USAGE_DETECTOR_RULES,
  type UsageDetector,
} from '@maintenance/domain/value-objects/usage-detector';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

// A part of the station config that the evidence of a usage pattern names: then the config, not the code, causes it.
export interface NamedConfigElement {
  readonly kind: 'tool' | 'skill';
  readonly name: string;
}

interface Named {
  readonly detector: UsageDetector;
  readonly subject: string | null;
}

const SKILL_TOOL = 'Skill';

const MISSING_TOOL = /\bNo such tool available: ([^\s.,;]+)/;

const SKILL_PATH = /\.claude\/skills\/([\w.-]+)/;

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
const callOf = (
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
  const { detector, subject } = finding;

  if (USAGE_DETECTOR_RULES[detector].subject !== 'tool' || subject === null) {
    return null;
  }

  const call = callOf(detector, subject);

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

  if (call.tool === SKILL_TOOL) {
    return { kind: 'skill', name: call.command ?? call.tool };
  }

  const skill = SKILL_PATH.exec(`${call.command ?? ''}\n${call.error ?? ''}`);

  return skill ? { kind: 'skill', name: skill[1] } : null;
};

// The types a pattern of the detector can have: its own, and the station config when its evidence can name a part of it.
export const usagePatternTypesOf = (
  detector: UsageDetector,
): readonly PatternType[] => {
  const { type, subject } = USAGE_DETECTOR_RULES[detector];

  return type === 'codebase' && subject === 'tool' ? [type, 'station'] : [type];
};

// A usage pattern whose evidence names a part of the station config is about that config, whatever its detector usually finds.
export const usagePatternTypeOf = (finding: Named): PatternType => {
  const { type } = USAGE_DETECTOR_RULES[finding.detector];

  return type === 'codebase' && namedConfigElementOf(finding) !== null
    ? 'station'
    : type;
};
