import type { ToolOutput } from '@integrations/application/ports/integration-runtime.port';
import {
  asJson,
  plainJson,
} from '@integrations/infrastructure/integrations/templating';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { startOf } from '@shared-kernel/domain/cut';
import { firstOf } from '@shared-kernel/domain/item-at';

const MAX_OUTPUT_CHARS = 500;

const textOf = (result: CallToolResult): string | null => {
  const only = firstOf(result.content);

  return only?.type === 'text' && result.content.length === 1
    ? only.text
    : null;
};

const parsedOr = (text: string): ToolOutput => {
  try {
    return plainJson(JSON.parse(text));
  } catch {
    return text;
  }
};

const outputOf = (result: CallToolResult): string =>
  startOf(textOf(result) ?? asJson(result.content), MAX_OUTPUT_CHARS);

export const mcpOutput = (result: CallToolResult, tool: string): ToolOutput => {
  if (result.isError) {
    throw new UpstreamError(
      `using ${tool}`,
      `the MCP server answered with an error: ${outputOf(result)}`,
      null,
      false,
    );
  }

  if (result.structuredContent !== undefined) {
    return plainJson(result.structuredContent);
  }

  const text = textOf(result);

  return text === null ? plainJson(result.content) : parsedOr(text);
};
