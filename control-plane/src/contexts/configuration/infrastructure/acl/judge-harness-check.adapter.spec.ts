import { JudgeHarnesses } from '@configuration/infrastructure/acl/judge-harness-check.adapter';
import { describe, expect, it } from 'vitest';

const harnesses = new JudgeHarnesses(
  { problemOf: () => null },
  { catalogue: () => [] },
);

describe('JudgeHarnesses.toolsIn', () => {
  it('names the MCP servers, hooks and notify command in a codex config.toml', () => {
    expect(
      harnesses.toolsIn('codex', {
        codex: [
          'model_reasoning_summary = "auto"',
          'notify = ["say", "done"]',
          '[mcp_servers.linear]',
          'command = "npx"',
        ].join('\n'),
      }),
    ).toEqual(['notify', 'mcp_servers']);
  });

  it('names the MCP servers and hooks in claude-code settings, keeping model settings', () => {
    expect(
      harnesses.toolsIn('claude-code', {
        'claude-code': {
          model: 'claude-opus-5-5',
          hooks: { PreToolUse: [] },
          mcpServers: { linear: { command: 'npx' } },
        },
      }),
    ).toEqual(['hooks', 'mcpServers']);
  });

  it('names the commands claude-code runs for credentials and telemetry', () => {
    expect(
      harnesses.toolsIn('claude-code', {
        'claude-code': {
          apiKeyHelper: '/bin/key',
          awsAuthRefresh: 'aws sso login',
          awsCredentialExport: '/bin/creds',
          otelHeadersHelper: '/bin/headers',
        },
      }),
    ).toEqual([
      'apiKeyHelper',
      'awsAuthRefresh',
      'awsCredentialExport',
      'otelHeadersHelper',
    ]);
  });

  it('names the MCP servers, plugins, formatters and language servers in an opencode config', () => {
    expect(
      harnesses.toolsIn('opencode', {
        opencode: {
          model: 'anthropic/claude-opus-5-5',
          mcp: {},
          plugin: [],
          formatter: {},
          lsp: {},
        },
      }),
    ).toEqual(['mcp', 'plugin', 'formatter', 'lsp']);
  });

  it('finds nothing in settings that start nothing, or in another harness’s settings', () => {
    expect(
      harnesses.toolsIn('claude-code', {
        'claude-code': { model: 'claude-opus-5-5' },
        codex: '[mcp_servers.linear]\ncommand = "npx"',
      }),
    ).toEqual([]);
  });
});
