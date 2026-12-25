import { mcpToolWrites } from '@integrations/domain/services/operation-writes';
import {
  describedAs,
  firstByName,
  isNameable,
  type OperationRecord,
  type ReadOperations,
  shownName,
  toolWordsOf,
} from '@integrations/infrastructure/specs/operation-record';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

type Properties = Readonly<Record<string, unknown>>;

const isProperties = (value: unknown): value is Properties =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const descriptionOf = (schema: unknown): string | null =>
  isProperties(schema) && typeof schema.description === 'string'
    ? schema.description.trim() || null
    : null;

const recordOf = (tool: Tool): OperationRecord | string => {
  const name = toolWordsOf(tool.name);
  const properties = isProperties(tool.inputSchema.properties)
    ? tool.inputSchema.properties
    : {};
  const required = new Set(tool.inputSchema.required);
  const unnameable = Object.keys(properties).find((each) => !isNameable(each));

  if (name === '') {
    return `skips ${shownName(tool.name)}. It has no name that a tool can take`;
  }

  if (nonEmpty(unnameable)) {
    return `skips ${shownName(tool.name)}. It takes ${shownName(unnameable)}, which a tool cannot take`;
  }

  return {
    name,
    upstream: tool.name,
    description: describedAs(
      tool.description,
      tool.title ?? tool.annotations?.title ?? `Use ${tool.name}`,
    ),
    inputs: Object.entries(properties).map(([input, schema]) => ({
      name: input,
      schema,
      required: required.has(input),
      description: descriptionOf(schema),
    })),
    writes: mcpToolWrites(tool.annotations),
    call: { kind: 'mcp', tool: tool.name },
  };
};

export const mcpOperations = (tools: readonly Tool[]): ReadOperations => {
  const records: OperationRecord[] = [];
  const skipped: string[] = [];

  for (const tool of tools) {
    const read = recordOf(tool);

    if (typeof read === 'string') {
      skipped.push(read);
    } else {
      records.push(read);
    }
  }

  const unique = firstByName(records);

  return {
    operations: unique.operations,
    skipped: [...skipped, ...unique.skipped],
  };
};
