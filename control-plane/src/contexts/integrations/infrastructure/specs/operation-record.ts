import {
  type OperationCall,
  SpecOperation,
} from '@integrations/domain/value-objects/spec-operation.vo';
import { cut, startOf } from '@shared-kernel/domain/cut';
import {
  INPUT_NAME,
  slugify,
} from '@shared-kernel/domain/value-objects/identifier-shapes';

export interface OperationRecord {
  readonly name: string;
  readonly upstream: string;
  readonly description: string;
  readonly inputs: readonly {
    readonly name: string;
    readonly schema: unknown;
    readonly required: boolean;
    readonly description: string | null;
  }[];
  readonly writes: boolean;
  readonly call: OperationCall;
}

export interface ReadOperations {
  readonly operations: readonly OperationRecord[];
  readonly skipped: readonly string[];
}

export class SpecUnreadable extends Error {
  constructor(readonly because: string) {
    super(because);
    this.name = 'SpecUnreadable';
  }
}

// A problem is a sentence without its full stop.
export const notReadAs = (refused: Error): string =>
  `was not read: ${refused.message.replace(/\.$/, '')}`;

// The team did not agree yet that the token of its connection goes to the host of the spec.
export class SpecHostNotAgreed extends SpecUnreadable {
  constructor(because: string) {
    super(because);
    this.name = 'SpecHostNotAgreed';
  }
}

const MAX_DESCRIPTION = 1000;

const MAX_SHOWN_NAME = 128;

const NAMEABLE = new RegExp(`^${INPUT_NAME}$`);

export const isNameable = (name: string): boolean => NAMEABLE.test(name);

export const shownName = (upstream: string): string =>
  cut(upstream, MAX_SHOWN_NAME);

export const toolWordsOf = (upstream: string): string =>
  slugify(
    upstream
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .replace(/([A-Z])(?=[A-Z][a-z])/g, '$1-'),
  );

export const describedAs = (text: unknown, otherwise: string): string => {
  const trimmed = typeof text === 'string' ? text.trim() : '';

  return startOf(trimmed === '' ? otherwise : trimmed, MAX_DESCRIPTION);
};

export const firstByName = (
  records: readonly OperationRecord[],
): ReadOperations => {
  const named = new Map<string, OperationRecord>();
  const skipped: string[] = [];

  for (const record of records) {
    const nameProblem = SpecOperation.problemWithName(record.upstream);

    if (nameProblem !== null) {
      skipped.push(`skips ${shownName(record.upstream)}. It ${nameProblem}`);
    } else if (named.has(record.name)) {
      skipped.push(
        `skips ${shownName(record.upstream)}. Another operation is also called ${record.name}`,
      );
    } else {
      named.set(record.name, record);
    }
  }

  return { operations: [...named.values()], skipped };
};
