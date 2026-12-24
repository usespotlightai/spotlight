import { InvalidIntegrationPartError } from '@integrations/domain/exceptions/invalid-integration-part.error';
import { cut } from '@shared-kernel/domain/cut';
import {
  INPUT_NAME,
  isSlug,
  slugAdvice,
  WHOLE_CALL_INPUT,
} from '@shared-kernel/domain/value-objects/identifier-shapes';
import type { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';

const OPERATION_INPUT = new RegExp(`^${INPUT_NAME}$`);

const HTTP_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
] as const;

export type HttpMethod = (typeof HTTP_METHODS)[number];

export type ParameterPlace = 'path' | 'query' | 'header';

export interface OperationParameter {
  readonly name: string;
  readonly in: ParameterPlace;
  readonly style: string;
  readonly explode: boolean;
}

export type OperationCall =
  | {
      readonly kind: 'http';
      readonly method: HttpMethod;
      readonly server: string;
      readonly path: string;
      readonly params: readonly OperationParameter[];
      readonly body: {
        readonly input: string;
        readonly contentType: string;
      } | null;
    }
  | {
      readonly kind: 'graphql';
      readonly endpoint: string;
      readonly operation: 'query' | 'mutation';
      readonly field: string;
      readonly document: string;
      readonly variables: readonly string[];
    }
  | {
      readonly kind: 'mcp';
      readonly tool: string;
    };

export interface OperationInput {
  readonly name: string;
  readonly schema: InputSchema;
  readonly required: boolean;
  readonly description: string | null;
}

// Far above the 128 characters that MCP recommends: it only recommends them, and an OpenAPI operation without an id is named by its whole path.
const MAX_UPSTREAM_NAME = 1024;

interface OperationParts {
  readonly name: string;
  readonly upstream: string;
  readonly description: string;
  readonly inputs: readonly OperationInput[];
  readonly writes: boolean;
  readonly call: OperationCall;
}

const invalidOperation = (upstream: string, because: string) =>
  new InvalidIntegrationPartError(
    `operation ${JSON.stringify(upstream)}`,
    because,
  );

export class SpecOperation {
  private constructor(
    readonly name: string,
    readonly upstream: string,
    readonly description: string,
    readonly inputs: readonly OperationInput[],
    readonly writes: boolean,
    readonly call: OperationCall,
  ) {}

  static problemWithName(upstream: string): string | null {
    return upstream.length > MAX_UPSTREAM_NAME
      ? `has a name of ${upstream.length} characters. Spotlight takes names of at most ${MAX_UPSTREAM_NAME} characters`
      : null;
  }

  static of(input: OperationParts): SpecOperation {
    const nameProblem = SpecOperation.problemWithName(input.upstream);

    if (nameProblem !== null) {
      throw invalidOperation(
        cut(input.upstream, MAX_UPSTREAM_NAME),
        nameProblem,
      );
    }

    return SpecOperation.checked(input);
  }

  static rehydrate(stored: OperationParts): SpecOperation {
    return SpecOperation.checked(stored);
  }

  private static checked(input: OperationParts): SpecOperation {
    const invalid = (because: string) =>
      invalidOperation(input.upstream, because);
    const description = input.description.trim();

    if (!isSlug(input.name)) {
      throw invalid(`is not valid. ${slugAdvice('create-issue')}`);
    }

    if (description === '') {
      throw invalid('says nothing about what it does');
    }

    const names = input.inputs.map((each) => each.name);

    for (const name of names) {
      if (!OPERATION_INPUT.test(name) || name === WHOLE_CALL_INPUT) {
        throw invalid(
          `takes ${JSON.stringify(name)}, which a tool cannot take`,
        );
      }
    }

    const named = new Set(names);

    if (named.size !== names.length) {
      throw invalid('takes one input twice');
    }

    const call = input.call;

    if (call.kind === 'http') {
      if (!call.path.startsWith('/')) {
        throw invalid('calls a path that does not begin with /');
      }

      const passed = [
        ...call.params.map((each) => each.name),
        ...(call.body ? [call.body.input] : []),
      ];

      if (passed.some((each) => !named.has(each))) {
        throw invalid('sends an input it does not take');
      }
    } else if (call.kind === 'graphql') {
      if (call.variables.some((each) => !named.has(each))) {
        throw invalid('sends a variable it does not take');
      }
    } else if (call.tool.trim() === '') {
      throw invalid('calls an MCP tool it does not name');
    }

    return new SpecOperation(
      input.name,
      input.upstream,
      description,
      input.inputs,
      input.writes,
      call,
    );
  }

  takes(name: string): boolean {
    return this.inputs.some((each) => each.name === name);
  }

  equals(other: SpecOperation): boolean {
    return this.name === other.name && this.upstream === other.upstream;
  }
}
