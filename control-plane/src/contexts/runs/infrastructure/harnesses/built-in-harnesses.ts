import { Injectable } from '@nestjs/common';
import type {
  HarnessNote,
  HarnessProfileShape,
  ProfileReview,
  ReadyProfileShape,
} from '@runs/application/contracts/harness-profile.contract';
import {
  type RunCommandShape,
  TRACE_PARENT_VAR,
} from '@runs/application/contracts/run-spec.contract';
import type {
  Chosen,
  HarnessCatalogueEntry,
  HarnessLaunchPort,
  PreparedHarness,
  SkillsHome,
} from '@runs/application/ports/harness-launch.port';
import type { HarnessProfileReviewPort } from '@runs/application/ports/harness-profile-review.port';
import { HarnessCommand } from '@runs/domain/value-objects/harness-command.vo';
import {
  type HarnessSettings,
  type PermissionKind,
  type ReadyProfile,
  readyProfile,
} from '@runs/domain/value-objects/ready-profile';
import type {
  HarnessProtocol,
  SessionOption,
} from '@runs/domain/value-objects/run-spec.vo';
import { isRunnerVariable } from '@runs/domain/value-objects/runner-variables';
import { claudeCodeProfile } from '@runs/infrastructure/harnesses/profiles/claude-code.profile';
import { codexProfile } from '@runs/infrastructure/harnesses/profiles/codex.profile';
import { cursorProfile } from '@runs/infrastructure/harnesses/profiles/cursor.profile';
import { opencodeProfile } from '@runs/infrastructure/harnesses/profiles/opencode.profile';
import {
  isObject,
  noteOnNative,
  type ProfileTranslator,
  type TranslatedProfile,
} from '@runs/infrastructure/harnesses/profiles/profile-translator';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { EFFORTS } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import { parse } from 'smol-toml';

type ModelBinding =
  | { readonly kind: 'env'; readonly name: string }
  | { readonly kind: 'arg'; readonly flag: string }
  | { readonly kind: 'config'; readonly key: string }
  | { readonly kind: 'session-option'; readonly id: string };

type EffortBinding =
  | { readonly kind: 'env'; readonly name: string }
  | { readonly kind: 'model-bracket' }
  | { readonly kind: 'config'; readonly key: string }
  | { readonly kind: 'session-option'; readonly id: string };

interface Definition {
  readonly id: string;
  readonly name: string;
  readonly executable: string;
  readonly args: readonly string[];
  readonly protocol: HarnessProtocol;
  readonly env: Readonly<Record<string, string>>;
  readonly configEnv: string | null;
  readonly config?: Readonly<Record<string, unknown>>;
  readonly modelBinding: ModelBinding;
  readonly effortBinding: EffortBinding | null;
  readonly efforts: readonly string[];
  readonly discovery: readonly string[];
  readonly versionProbe: readonly string[];
  readonly priceProbe?: readonly string[];
  readonly harnessKeys: readonly string[];
  readonly skills: SkillsHome;
  readonly profile: ProfileTranslator;
}

const BRIEFED_SKILLS: SkillsHome = {
  directory: '.spotlight/skills',
  readByHarness: false,
};

const CLAUDE_CLI = [
  "const { createRequire } = require('node:module');",
  "const { execFileSync } = require('node:child_process');",
  "const { realpathSync } = require('node:fs');",
  "const found = (named) => { for (const each of named) { try { return sdk.resolve(each); } catch {} } return ''; };",
  "const bridge = process.env.CLAUDE_CODE_EXECUTABLE ? '' : realpathSync(execFileSync('sh', ['-c', 'command -v claude-agent-acp']).toString().trim());",
  "const sdk = bridge ? createRequire(createRequire(bridge).resolve('@anthropic-ai/claude-agent-sdk')) : null;",
  "const base = '@anthropic-ai/claude-agent-sdk-' + process.platform + '-' + process.arch;",
  "const musl = process.platform === 'linux' && !process.report?.getReport()?.header?.glibcVersionRuntime;",
  "const named = process.platform === 'linux' ? (musl ? [base + '-musl', base] : [base, base + '-musl']) : [base];",
  "const ext = process.platform === 'win32' ? '.exe' : '';",
  "const cli = process.env.CLAUDE_CODE_EXECUTABLE || found(named.map((each) => each + '/claude' + ext));",
];

const CLAUDE_CLI_VERSION = [
  ...CLAUDE_CLI,
  "process.stdout.write(execFileSync(cli, ['--version']));",
].join('\n');

// Claude Code prices a model it does not know at the rate of its default model, and only its own result says so
// (`modelUsage[].costBasis`): the bridge leaves that out. So this asks the CLI that the bridge runs, with one request to a
// server of its own. It needs no key and no network, and none of the run's settings or telemetry reach it.
const CLAUDE_PRICE_PROBE = [
  ...CLAUDE_CLI,
  "const { createServer } = require('node:http');",
  "const { execFile } = require('node:child_process');",
  "const { mkdtempSync, rmSync } = require('node:fs');",
  'const model = process.argv[1];',
  'const usage = { input_tokens: 1000, output_tokens: 1000 };',
  'const server = createServer((request, response) => {',
  '  request.resume();',
  "  if (request.method !== 'POST' || !/\\/v1\\/messages(\\?|$)/.test(request.url)) { response.writeHead(404).end('{}'); return; }",
  "  response.writeHead(200, { 'content-type': 'text/event-stream' });",
  "  const send = (type, data) => response.write('event: ' + type + '\\ndata: ' + JSON.stringify({ type, ...data }) + '\\n\\n');",
  "  send('message_start', { message: { id: 'msg_probe', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage } });",
  "  send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });",
  "  send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'ok' } });",
  "  send('content_block_stop', { index: 0 });",
  "  send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage });",
  "  send('message_stop', {});",
  '  response.end();',
  '});',
  "server.listen(0, '127.0.0.1', () => {",
  "  const home = mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'price-probe-'));",
  "  const env = { PATH: process.env.PATH, HOME: home, ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + server.address().port, ANTHROPIC_API_KEY: 'price-probe', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };",
  "  const args = ['-p', 'price', '--model', model, '--output-format', 'json', '--settings', JSON.stringify({ disableAllHooks: true })];",
  '  const asked = execFile(cli, args, { cwd: home, env, timeout: 25000 }, (error, out) => {',
  "    let answer = 'unknown';",
  '    try {',
  '      const used = Object.values([].concat(JSON.parse(out)).pop().modelUsage);',
  "      if (used.length > 0 && used.every((each) => each.costBasis === 'list' || each.costBasis === 'managed')) answer = 'known';",
  '    } catch {}',
  '    process.stdout.write(answer);',
  '    rmSync(home, { recursive: true, force: true });',
  '    server.closeAllConnections();',
  '    server.close();',
  '  });',
  '  asked.stdin.end();',
  '});',
].join('\n');

const CLAUDE_CODE: Definition = {
  id: 'claude-code',
  name: 'Claude Code',
  executable: 'claude-agent-acp',
  args: [],
  protocol: 'acp/2',
  configEnv: null,
  modelBinding: { kind: 'env', name: 'ANTHROPIC_MODEL' },
  efforts: EFFORTS,
  effortBinding: { kind: 'env', name: 'CLAUDE_CODE_EFFORT_LEVEL' },
  skills: { directory: '.claude/skills', readByHarness: true },
  discovery: [
    'sh',
    '-c',
    'if [ -n "$ANTHROPIC_API_KEY" ]; then ' +
      'auth="x-api-key: $ANTHROPIC_API_KEY"; ' +
      'else auth="authorization: Bearer $CLAUDE_CODE_OAUTH_TOKEN"; fi; ' +
      'curl -sf https://api.anthropic.com/v1/models ' +
      '-H "$auth" -H "anthropic-version: 2023-06-01" | jq -r ".data[].id"',
  ],
  versionProbe: ['node', '-e', CLAUDE_CLI_VERSION],
  priceProbe: ['node', '-e', CLAUDE_PRICE_PROBE],
  harnessKeys: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'],
  env: {
    // oxlint-disable-next-line no-template-curly-in-string -- expanded by the runner
    CLAUDE_CONFIG_DIR: '${SPOTLIGHT_STATE_DIR}/claude',
    CLAUDE_CODE_ENABLE_TELEMETRY: '1',
    CLAUDE_CODE_ENHANCED_TELEMETRY_BETA: '1',
    OTEL_TRACES_EXPORTER: 'otlp',
    OTEL_METRICS_EXPORTER: 'none',
    OTEL_LOGS_EXPORTER: 'none',
    OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
    // oxlint-disable-next-line no-template-curly-in-string -- expanded by the runner
    OTEL_EXPORTER_OTLP_ENDPOINT: '${SPOTLIGHT_TELEMETRY_URL}',
    OTEL_TRACES_EXPORT_INTERVAL: '1000',
  },
  profile: claudeCodeProfile,
};

const CURSOR: Definition = {
  id: 'cursor',
  name: 'Cursor CLI',
  executable: 'cursor-agent',
  args: ['acp'],
  protocol: 'acp/1',
  env: {},
  configEnv: null,
  modelBinding: { kind: 'arg', flag: '--model' },
  efforts: EFFORTS,
  effortBinding: { kind: 'model-bracket' },
  discovery: ['cursor-agent', 'models'],
  versionProbe: ['cursor-agent', '--version'],
  harnessKeys: ['CURSOR_API_KEY'],
  skills: BRIEFED_SKILLS,
  profile: cursorProfile,
};

const CODEX: Definition = {
  id: 'codex',
  name: 'Codex',
  executable: 'codex-acp',
  args: [],
  protocol: 'acp/1',
  env: {
    // oxlint-disable-next-line no-template-curly-in-string -- expanded by the runner
    CODEX_HOME: '${SPOTLIGHT_STATE_DIR}/codex',
  },
  configEnv: 'CODEX_CONFIG',
  modelBinding: { kind: 'config', key: 'model' },
  efforts: EFFORTS,
  effortBinding: { kind: 'config', key: 'model_reasoning_effort' },
  discovery: [
    'sh',
    '-c',
    'curl -sf https://api.openai.com/v1/models ' +
      // oxlint-disable-next-line no-template-curly-in-string -- expanded by the shell
      '-H "authorization: Bearer ${CODEX_API_KEY:-$OPENAI_API_KEY}" | ' +
      'jq -r ".data[].id" | grep -E "^(gpt|o[0-9]|codex)"',
  ],
  versionProbe: ['codex-acp', 'cli', '-V'],
  harnessKeys: ['CODEX_API_KEY', 'OPENAI_API_KEY'],
  skills: BRIEFED_SKILLS,
  profile: codexProfile,
};

const OPENCODE: Definition = {
  id: 'opencode',
  name: 'OpenCode',
  executable: 'opencode',
  args: ['acp'],
  protocol: 'acp/1',
  env: {
    // oxlint-disable-next-line no-template-curly-in-string -- expanded by the runner
    OPENCODE_DB: '${SPOTLIGHT_STATE_DIR}/opencode.db',
    OPENCODE_DISABLE_AUTOUPDATE: '1',
  },
  configEnv: 'OPENCODE_CONFIG_CONTENT',
  config: { share: 'disabled', autoupdate: false },
  modelBinding: { kind: 'config', key: 'model' },
  efforts: EFFORTS,
  effortBinding: { kind: 'session-option', id: 'effort' },
  discovery: ['opencode', 'models'],
  versionProbe: ['opencode', '--version'],
  harnessKeys: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY'],
  skills: { directory: '.opencode/skills', readByHarness: true },
  profile: opencodeProfile,
};

const DEFINITIONS: readonly Definition[] = [
  CLAUDE_CODE,
  CURSOR,
  CODEX,
  OPENCODE,
];

const DEFAULT_HARNESS = HarnessId.of(CLAUDE_CODE.id);

const nativeProblem = (
  def: Definition,
  native: unknown,
): HarnessNote | null => {
  if (def.profile.native === 'json') {
    return isObject(native)
      ? null
      : noteOnNative(
          def.id,
          [],
          `is ${def.name}’s own settings, as a JSON object`,
        );
  }

  if (typeof native !== 'string') {
    return noteOnNative(
      def.id,
      [],
      `is ${def.name}’s own config.toml, as text`,
    );
  }

  try {
    parse(native);
    return null;
  } catch (error) {
    return noteOnNative(
      def.id,
      [],
      `is ${def.name}’s own config.toml, and does not read as TOML: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`,
    );
  }
};

@Injectable()
export class BuiltInHarnesses
  implements HarnessLaunchPort, HarnessProfileReviewPort
{
  skillsFor(id: HarnessId): SkillsHome | null {
    return this.definition(id)?.skills ?? null;
  }

  skillHomes(): readonly string[] {
    return [...new Set(DEFINITIONS.map((each) => each.skills.directory))];
  }

  settingFiles(): readonly string[] {
    return DEFINITIONS.flatMap((each) => each.profile.lays);
  }

  commandFor(id: HarnessId, chosen: Chosen): RunCommandShape | null {
    const def = this.definition(id);

    return def ? commandOf(def, chosen, {}).started() : null;
  }

  preparedFor(
    id: HarnessId,
    chosen: Chosen & { readonly profile: ReadyProfileShape | null },
  ): PreparedHarness | null {
    const def = this.definition(id);

    if (!def) {
      return null;
    }

    if (!chosen.profile) {
      const files = def.profile.bare();

      return {
        command: commandOf(def, chosen, {}).started(),
        setup:
          files.length > 0
            ? { files: [...files], mcpServers: [], askKinds: [] }
            : null,
      };
    }

    const profile: ReadyProfile = chosen.profile;
    const translated = def.profile.translate(profile);

    return {
      command: commandOf(
        def,
        chosen,
        translated.config,
        translated.env,
      ).started(),
      setup: setupOf(profile, translated),
    };
  }

  readyProfile(shape: HarnessProfileShape): ReadyProfileShape {
    return readyProfile(
      ProfileKey.of(shape.key),
      {
        rules: shape.rules,
        mcpServers: shape.mcpServers,
        native: shape.native,
      },
      shape.secrets,
      shape.sandboxEnv,
    );
  }

  review(profile: HarnessProfileShape): ProfileReview {
    const known = new Set(DEFINITIONS.map((each) => each.id));
    const problems: HarnessNote[] = Object.keys(profile.native)
      .filter((harness) => !known.has(harness))
      .map((harness) =>
        noteOnNative(
          harness,
          [],
          `names no harness Spotlight runs; it runs ${[...known].join(', ')}`,
        ),
      );
    const setters = new Map<string, string[]>();

    for (const def of DEFINITIONS) {
      const native = profile.native[def.id];
      const problem = native === undefined ? null : nativeProblem(def, native);

      if (problem) {
        problems.push(problem);
        continue;
      }

      for (const variable of harnessVariables(def, profile)) {
        setters.set(variable, [...(setters.get(variable) ?? []), def.id]);
      }
    }

    problems.push(
      ...profile.sandboxEnv.flatMap(({ variable }) =>
        variableProblems(variable, setters.get(variable) ?? []),
      ),
    );

    return {
      problems,
      warnings:
        problems.length > 0
          ? []
          : DEFINITIONS.flatMap(
              (def) => def.profile.translate(profile).warnings,
            ),
    };
  }

  defaultHarness(): HarnessId {
    return DEFAULT_HARNESS;
  }

  catalogue(): readonly HarnessCatalogueEntry[] {
    return DEFINITIONS.map((def) => ({
      id: def.id,
      name: def.name,
      executable: def.executable,
      efforts: def.efforts,
      discovery: def.discovery,
      versionProbe: def.versionProbe,
      harnessKeys: def.harnessKeys,
    }));
  }

  private definition(id: HarnessId): Definition | undefined {
    return DEFINITIONS.find((each) => each.id === id.value);
  }
}

const harnessVariables = (
  def: Definition,
  profile: HarnessProfileShape,
): readonly string[] => [
  ...Object.keys(def.env),
  ...Object.keys(def.profile.translate(profile).env),
  ...(nonEmpty(def.configEnv) ? [def.configEnv] : []),
  ...(def.modelBinding.kind === 'env' ? [def.modelBinding.name] : []),
  ...(def.effortBinding?.kind === 'env' ? [def.effortBinding.name] : []),
  ...def.harnessKeys,
];

const variableProblems = (
  variable: string,
  setters: readonly string[],
): readonly HarnessNote[] => {
  if (isRunnerVariable(variable)) {
    return [
      {
        about: 'env',
        variable,
        reason: `sets ${variable}, which the runner sets in every sandbox`,
      },
    ];
  }

  if (variable === TRACE_PARENT_VAR) {
    return [
      {
        about: 'env',
        variable,
        reason: `sets ${variable}, which the harness command sets on every run`,
      },
    ];
  }

  return setters.length > 0
    ? [
        {
          about: 'env',
          variable,
          reason: `sets ${variable}, which a harness sets itself: ${setters.join(', ')}`,
        },
      ]
    : [];
};

const commandOf = (
  def: Definition,
  chosen: Chosen,
  overrides: Readonly<Record<string, unknown>>,
  extraEnv: Readonly<Record<string, string>> = {},
): HarnessCommand => {
  const args = [...def.args];
  const env: Record<string, string> = { ...def.env, ...extraEnv };
  const config: Record<string, unknown> = { ...def.config };
  const sessionOptions: SessionOption[] = [];

  const value =
    def.effortBinding?.kind === 'model-bracket' && chosen.model && chosen.effort
      ? `${chosen.model.value}[effort=${chosen.effort.value}]`
      : (chosen.model?.value ?? null);

  if (value !== null) {
    if (def.modelBinding.kind === 'env') {
      env[def.modelBinding.name] = value;
    } else if (def.modelBinding.kind === 'arg') {
      args.push(def.modelBinding.flag, value);
    } else if (def.modelBinding.kind === 'session-option') {
      sessionOptions.push({ id: def.modelBinding.id, value });
    } else {
      config[def.modelBinding.key] = value;
    }
  }

  if (def.effortBinding?.kind === 'env' && chosen.effort) {
    env[def.effortBinding.name] = chosen.effort.value;
  }

  if (def.effortBinding?.kind === 'config' && chosen.effort) {
    config[def.effortBinding.key] = chosen.effort.value;
  }

  if (def.effortBinding?.kind === 'session-option' && chosen.effort) {
    sessionOptions.push({
      id: def.effortBinding.id,
      value: chosen.effort.value,
      optional: true,
    });
  }

  const configured = { ...config, ...overrides };

  if (nonEmpty(def.configEnv) && Object.keys(configured).length > 0) {
    env[def.configEnv] = JSON.stringify(configured);
  }

  return HarnessCommand.of({
    executable: def.executable,
    args,
    protocol: def.protocol,
    env,
    sessionOptions,
    priceProbe: def.priceProbe,
  });
};

const ACP_KINDS: Readonly<Record<PermissionKind, readonly string[]>> = {
  read: ['read', 'search'],
  edit: ['edit', 'delete', 'move'],
  execute: ['execute'],
};

const askKindsOf = (profile: HarnessSettings): string[] => [
  ...new Set(
    profile.rules
      .filter((rule) => rule.decision === 'ask')
      .flatMap((rule) => ACP_KINDS[rule.kind]),
  ),
];

const setupOf = (
  profile: HarnessSettings,
  translated: TranslatedProfile,
): PreparedHarness['setup'] => ({
  files: translated.files.map(({ path, text }) => ({ path, text })),
  ...(translated.session ? { session: translated.session } : {}),
  mcpServers: profile.mcpServers.map((server) => ({
    name: server.name,
    command: server.command,
    args: [...server.args],
    env: Object.entries(server.env).map(([name, value]) => ({ name, value })),
  })),
  askKinds: askKindsOf(profile),
});
