import { DIGEST_LIMITS } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { ISO_TIME } from '@maintenance/domain/services/volatile-tokens';
import { startOf } from '@shared-kernel/domain/cut';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const TIME_OF_DAY = /(?<![\d:])\d{1,2}:\d{2}:\d{2}(?:\.\d+)?(?![\d:])/g;

const TEMP_PATH =
  /(?:\/private)?\/(?:tmp|var\/tmp|var\/folders\/[^\s/"'`]+\/[^\s/"'`]+\/T)\/[^\s/"'`]*\d[^\s/"'`]*/g;

const SHELL_PROSE_KEYS: ReadonlySet<string> = new Set(['description']);

const NO_KEYS: ReadonlySet<string> = new Set();

const HASHED = ' #';

const FNV_OFFSET = 0x811c9dc5;

const FNV_PRIME = 0x01000193;

const hashOf = (text: string): string => {
  let hash = FNV_OFFSET;

  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), FNV_PRIME) >>> 0;
  }

  return hash.toString(16).padStart(8, '0');
};

const steadied = (text: string): string =>
  text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(ISO_TIME, '<time>')
    .replace(TIME_OF_DAY, '<time>')
    .replace(TEMP_PATH, '<tmp>');

const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const canonical = (value: unknown, prose: ReadonlySet<string>): unknown => {
  if (typeof value === 'string') {
    return steadied(value);
  }

  if (Array.isArray(value)) {
    return value.map((each) => canonical(each, NO_KEYS));
  }

  if (isFields(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .filter((key) => !prose.has(key))
        .sort()
        .map((key) => [key, canonical(value[key], NO_KEYS)]),
    );
  }

  return value;
};

const parsedOf = (input: string): { readonly value: unknown } | null => {
  try {
    return { value: JSON.parse(input) as unknown };
  } catch {
    return null;
  }
};

const within = (key: string): string => {
  if (key.length <= DIGEST_LIMITS.inputKey) {
    return key;
  }

  const hash = `${HASHED}${hashOf(key)}`;

  return `${startOf(key, DIGEST_LIMITS.inputKey - hash.length)}${hash}`;
};

export interface KeyedInput {
  readonly input: string | null;
  readonly inputCut: boolean;
  readonly shell: boolean;
}

export const inputKeyOf = (call: KeyedInput): string | null => {
  if (call.inputCut) {
    return null;
  }

  if (call.input === null) {
    return '';
  }

  const parsed = parsedOf(call.input);

  return within(
    parsed === null
      ? steadied(call.input)
      : JSON.stringify(
          canonical(parsed.value, call.shell ? SHELL_PROSE_KEYS : NO_KEYS),
        ),
  );
};

const CUT = ' …';

export const shownInputOf = (input: string | null): string | null => {
  const parsed = input === null ? null : parsedOf(input);
  const shown =
    parsed === null ? (input?.trim() ?? '') : JSON.stringify(parsed.value);

  if (!nonEmpty(shown)) {
    return null;
  }

  return shown.length > DIGEST_LIMITS.input
    ? `${startOf(shown, DIGEST_LIMITS.input - CUT.length)}${CUT}`
    : shown;
};
