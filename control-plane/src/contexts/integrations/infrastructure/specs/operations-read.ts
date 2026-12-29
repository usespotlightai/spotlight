import { InvalidIntegrationPartError } from '@integrations/domain/exceptions/invalid-integration-part.error';
import { SpecOperation } from '@integrations/domain/value-objects/spec-operation.vo';
import {
  type OperationRecord,
  type ReadOperations,
  shownName,
} from '@integrations/infrastructure/specs/operation-record';
import { InvalidInputSchemaError } from '@shared-kernel/domain/exceptions/invalid-input-schema.error';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';

interface OperationsRead {
  readonly operations: readonly SpecOperation[];
  readonly skipped: readonly string[];
}

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const schemaOf = ({
  name,
  schema,
}: OperationRecord['inputs'][number]): InputSchema => {
  try {
    return InputSchema.of(schema);
  } catch (error) {
    if (error instanceof InvalidInputSchemaError) {
      throw new InvalidIntegrationPartError(
        `input ${JSON.stringify(shownName(name))}`,
        `takes ${shownName(name)}, whose schema ${error.because}`,
      );
    }

    throw error;
  }
};

const operationOf = (record: OperationRecord): SpecOperation =>
  SpecOperation.of({
    ...record,
    inputs: record.inputs.map((each) => ({
      ...each,
      schema: schemaOf(each),
    })),
  });

export const operationsRead = (read: ReadOperations): OperationsRead => {
  const operations: SpecOperation[] = [];
  const skipped = [...read.skipped];

  for (const record of read.operations) {
    try {
      operations.push(operationOf(record));
    } catch (error) {
      skipped.push(
        `skips ${shownName(record.upstream)}. ${
          error instanceof InvalidIntegrationPartError
            ? `It ${error.because}`
            : reasonOf(error)
        }`,
      );
    }
  }

  return { operations, skipped };
};
