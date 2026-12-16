import type {
  JudgeHarnessCheck,
  JudgeHarnessProblem,
} from '@configuration/domain/services/judge-harness-check';
import type { JudgeChoice } from '@configuration/domain/value-objects/judge-choice.vo';
import type { HarnessCommandsPort } from '@runs/application/ports/harness-commands.port';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { parse } from 'smol-toml';

export const JUDGE_HARNESS_CHECK = Symbol('JUDGE_HARNESS_CHECK');

// The native settings of each harness that start something beside the model: MCP servers, hooks, plugins, or commands.
const TOOL_KEYS: Readonly<Record<string, readonly string[]>> = {
  codex: ['mcp_servers', 'hooks', 'notify'],
  'claude-code': [
    'mcpServers',
    'enabledMcpjsonServers',
    'enableAllProjectMcpServers',
    'hooks',
    'statusLine',
    'apiKeyHelper',
    'awsAuthRefresh',
    'awsCredentialExport',
    'otelHeadersHelper',
  ],
  opencode: ['mcp', 'plugin', 'formatter', 'lsp'],
};

// Codex takes its native settings as config.toml text, other harnesses as an object.
const nativeKeysOf = (native: unknown): readonly string[] => {
  if (typeof native === 'string') {
    try {
      return Object.keys(parse(native));
    } catch {
      return [];
    }
  }

  return typeof native === 'object' && native !== null && !Array.isArray(native)
    ? Object.keys(native)
    : [];
};

export class JudgeHarnesses implements JudgeHarnessCheck {
  constructor(
    private readonly commands: Pick<HarnessCommandsPort, 'problemOf'>,
    private readonly launch: Pick<HarnessLaunchPort, 'catalogue'>,
  ) {}

  problemOf(choice: JudgeChoice): JudgeHarnessProblem | null {
    return this.commands.problemOf({
      harness: choice.harness.value,
      model: choice.model.value,
      effort: choice.effort.value,
    });
  }

  keysOf(harness: string): readonly string[] {
    return (
      this.launch.catalogue().find((each) => each.id === harness)
        ?.harnessKeys ?? []
    );
  }

  toolsIn(
    harness: string,
    native: Readonly<Record<string, unknown>>,
  ): readonly string[] {
    const tools = TOOL_KEYS[harness] ?? [];

    return nativeKeysOf(native[harness]).filter((each) => tools.includes(each));
  }
}
