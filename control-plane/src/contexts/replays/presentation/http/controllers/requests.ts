import { ProblemException } from '@platform/http/resources/problem.exception';
import {
  RAISED_CEILINGS,
  type RaisedCeiling,
} from '@replays/domain/value-objects/ceiling-raise.vo';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';

const REQUEST = 'request';

const rejectAt = (field: readonly string[], reason: string): never => {
  throw ProblemException.invalid(REQUEST, [
    ConfigurationProblem.of({ path: '', at: FieldPath.of(field), reason }),
  ]);
};

const isFields = (body: unknown): body is Record<string, unknown> =>
  typeof body === 'object' && body !== null && !Array.isArray(body);

export const fieldsOf = (body: unknown): Record<string, unknown> =>
  isFields(body) ? body : {};

export const textAt = (
  body: unknown,
  field: string,
  reason: string,
): string => {
  const value = fieldsOf(body)[field];

  return typeof value === 'string' ? value : rejectAt([field], reason);
};

const isRaisedCeiling = (value: unknown): value is RaisedCeiling =>
  RAISED_CEILINGS.some((each) => each === value);

// The ceiling a person asks to raise: search, replay_check or search_month.
export const raisedCeilingIn = (body: unknown): RaisedCeiling => {
  const ceiling = fieldsOf(body).ceiling;

  return isRaisedCeiling(ceiling)
    ? ceiling
    : rejectAt(
        ['ceiling'],
        'Ceiling must be search, replay_check or search_month.',
      );
};

// The amount a refused replay check named in its raise, or null to propose what Spotlight kept of a refused start.
export const raiseToIn = (body: unknown): number | null => {
  const to = fieldsOf(body).to;

  if (to === undefined || to === null) {
    return null;
  }

  return typeof to === 'number' && Number.isFinite(to) && to > 0
    ? to
    : rejectAt(['to'], 'To must be an amount above 0.');
};

// The days a person asked a canary to run, or null for as long as the station's volume needs.
export const daysIn = (body: unknown): number | null => {
  const days = fieldsOf(body).days;

  if (days === undefined || days === null) {
    return null;
  }

  return typeof days === 'number' && Number.isInteger(days) && days >= 1
    ? days
    : rejectAt(['days'], 'Days must be a whole number of days, at least 1.');
};

const countAt = (
  fields: Record<string, unknown>,
  at: readonly string[],
  reason: string,
): number => {
  const count = fields[at[at.length - 1]];

  return typeof count === 'number' ? count : rejectAt(at, reason);
};

const optionalTextAt = (
  fields: Record<string, unknown>,
  at: readonly string[],
  reason: string,
): string | null => {
  const text = fields[at[at.length - 1]];

  if (text === undefined || text === null) {
    return null;
  }

  return typeof text === 'string' ? text : rejectAt(at, reason);
};

const KEYED_FIELDS = ['secrets', 'skills', 'harnessProfiles'] as const;

interface ChangedIntegrationRequest {
  readonly key: string;
  readonly definition: Readonly<Record<string, unknown>> | null;
}

interface ChangedHookRequest {
  readonly key: string;
  readonly lines: readonly string[];
  readonly stations: readonly string[];
  readonly definition: Readonly<Record<string, unknown>> | null;
  readonly removed: boolean;
}

interface ChangedMemorySetRequest {
  readonly line: string | null;
  readonly station: string | null;
  readonly files: Readonly<Record<string, string>> | null;
  readonly removed: boolean;
}

type ChangedRequest = Partial<
  Record<(typeof KEYED_FIELDS)[number], readonly string[]>
> & {
  readonly integrations?: readonly ChangedIntegrationRequest[];
  readonly hooks?: readonly ChangedHookRequest[];
  readonly memories?: readonly ChangedMemorySetRequest[];
};

const isTexts = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((each) => typeof each === 'string');

const textsAt = (
  fields: Record<string, unknown>,
  at: readonly string[],
): readonly string[] => {
  const value = fields[at[at.length - 1]];

  if (value === undefined || value === null) {
    return [];
  }

  return isTexts(value) ? value : rejectAt(at, 'Must be a list of keys.');
};

const hookAt = (hook: unknown, index: number): ChangedHookRequest => {
  const fields = fieldsOf(hook);
  const at = ['changed', 'hooks', String(index)];

  return {
    key:
      typeof fields.key === 'string'
        ? fields.key
        : rejectAt([...at, 'key'], 'Must be the key of the hook.'),
    lines: textsAt(fields, [...at, 'lines']),
    stations: textsAt(fields, [...at, 'stations']),
    definition: definitionAt(
      fields.definition,
      [...at, 'definition'],
      'Must be the hook’s definition as planned.',
    ),
    removed:
      fields.removed === undefined || fields.removed === null
        ? false
        : typeof fields.removed === 'boolean'
          ? fields.removed
          : rejectAt([...at, 'removed'], 'Must be true or false.'),
  };
};

const MAX_MEMORY_SET_BYTES = 256 * 1024;

const isTextsByName = (
  value: unknown,
): value is Readonly<Record<string, string>> =>
  isFields(value) &&
  Object.values(value).every((each) => typeof each === 'string');

const filesAt = (
  files: unknown,
  at: readonly string[],
): Readonly<Record<string, string>> | null => {
  if (files === undefined || files === null) {
    return null;
  }

  if (!isTextsByName(files)) {
    return rejectAt(at, 'Must map each file name to its text.');
  }

  return Buffer.byteLength(JSON.stringify(files)) > MAX_MEMORY_SET_BYTES
    ? rejectAt(at, 'Must be at most 256 KiB as JSON.')
    : files;
};

const memorySetAt = (set: unknown, index: number): ChangedMemorySetRequest => {
  const fields = fieldsOf(set);
  const at = ['changed', 'memories', String(index)];

  return {
    line: optionalTextAt(
      fields,
      [...at, 'line'],
      'Must be the key of the line or left out.',
    ),
    station: optionalTextAt(
      fields,
      [...at, 'station'],
      'Must be the key of the station or left out.',
    ),
    files: filesAt(fields.files, [...at, 'files']),
    removed:
      fields.removed === undefined || fields.removed === null
        ? false
        : typeof fields.removed === 'boolean'
          ? fields.removed
          : rejectAt([...at, 'removed'], 'Must be true or false.'),
  };
};

const integrationAt = (
  integration: unknown,
  index: number,
): ChangedIntegrationRequest => {
  const fields = fieldsOf(integration);
  const at = ['changed', 'integrations', String(index)];
  const definition = fields.definition;

  return {
    key:
      typeof fields.key === 'string'
        ? fields.key
        : rejectAt([...at, 'key'], 'Must be the key of the integration.'),
    definition: definitionAt(
      definition,
      [...at, 'definition'],
      'Must be the integration’s definition as planned.',
    ),
  };
};

const MAX_DEFINITION_BYTES = 16 * 1024;

const definitionAt = (
  definition: unknown,
  at: readonly string[],
  reason: string,
): Record<string, unknown> | null => {
  if (definition === undefined || definition === null) {
    return null;
  }

  if (!isFields(definition)) {
    return rejectAt(at, reason);
  }

  return Buffer.byteLength(JSON.stringify(definition)) > MAX_DEFINITION_BYTES
    ? rejectAt(at, 'Must be at most 16 KiB as JSON.')
    : definition;
};

const listAt = <T>(
  changed: Record<string, unknown>,
  field: string,
  each: (item: unknown, index: number) => T,
): readonly T[] => {
  const items = changed[field];

  if (items === undefined || items === null) {
    return [];
  }

  return Array.isArray(items)
    ? items.map(each)
    : rejectAt(['changed', field], 'Must be a list.');
};

export const changedIn = (body: unknown): ChangedRequest => {
  const changed = fieldsOf(fieldsOf(body).changed);

  return {
    ...Object.fromEntries(
      KEYED_FIELDS.map((field) => [
        field,
        textsAt(changed, ['changed', field]),
      ]),
    ),
    integrations: listAt(changed, 'integrations', integrationAt),
    hooks: listAt(changed, 'hooks', hookAt),
    memories: listAt(changed, 'memories', memorySetAt),
  };
};

export const repeatsIn = (body: unknown): number => {
  const fields = fieldsOf(body);
  const repeats = fields.repeats;

  return repeats === undefined || repeats === null
    ? 1
    : countAt(fields, ['repeats'], 'Repeats must be a number.');
};

export const referenceIn = (
  body: unknown,
): {
  readonly commit: string | null;
  readonly pullRequest: number | null;
} => {
  const reference = fieldsOf(fieldsOf(body).reference);
  const pullRequest = reference.pullRequest;

  return {
    commit: optionalTextAt(
      reference,
      ['reference', 'commit'],
      'Commit must be a hex SHA or left out.',
    ),
    pullRequest:
      pullRequest === undefined || pullRequest === null
        ? null
        : countAt(
            reference,
            ['reference', 'pullRequest'],
            'Pull request must be a number or left out.',
          ),
  };
};
