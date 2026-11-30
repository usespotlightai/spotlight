import { DIGEST_LIMITS } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { ISO_TIME, UUID } from '@maintenance/domain/services/volatile-tokens';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const TIME_OF_DAY = /(?<![\d:])\d{1,2}:\d{2}:\d{2}(?:\.\d+)?(?![\d:])/g;

const TEMP_PATH =
  /(?:\/private)?\/(?:tmp|var\/tmp|var\/folders\/[^\s/"'`]+\/[^\s/"'`]+\/T)\/[^\s/"'`]*\d[^\s/"'`]*/g;

const HEX_ID =
  /(?<![0-9a-z])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,}(?![0-9a-z])/gi;

const LONG_DIGITS = /(?<!\d)\d{5,}(?!\d)/g;

const PROSE_KEYS: ReadonlySet<string> = new Set(['description']);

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
    .replace(UUID, '<id>')
    .replace(TEMP_PATH, '<tmp>')
    .replace(HEX_ID, '<hex>')
    .replace(LONG_DIGITS, '<n>');

const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const canonical = (value: unknown, top: boolean): unknown => {
  if (typeof value === 'string') {
    return steadied(value);
  }

  if (typeof value === 'number') {
    const shown = String(value);
    const steady = steadied(shown);

    return steady === shown ? value : steady;
  }

  if (Array.isArray(value)) {
    return value.map((each) => canonical(each, false));
  }

  if (isFields(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .filter((key) => !(top && PROSE_KEYS.has(key)))
        .sort()
        .map((key) => [key, canonical(value[key], false)]),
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

  return `${key.slice(0, DIGEST_LIMITS.inputKey - hash.length)}${hash}`;
};

export const inputKeyOf = (input: string | null): string => {
  if (input === null) {
    return '';
  }

  const parsed = parsedOf(input);

  return within(
    parsed === null
      ? steadied(input)
      : JSON.stringify(canonical(parsed.value, true)),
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
    ? `${shown.slice(0, DIGEST_LIMITS.input - CUT.length)}${CUT}`
    : shown;
};
