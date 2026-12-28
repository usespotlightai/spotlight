import {
  HookReply,
  type Packing,
} from '@integrations/domain/value-objects/hook-reply.vo';
import { fieldOf } from '@platform/json/field-of';
import { isDeeperThan, MOST_RECEIVED_LEVELS } from '@platform/json/json-depth';
import type { NetworkResponse } from '@runs/application/ports/network-calls.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Redact } from '@shared-kernel/domain/secrets-in-text';

// The whole answer decides about the event, so more of it is read than is stored.
const MAX_READ_BYTES = 1024 * 1024;

const MAX_STORED_BYTES = 16 * 1024;

// What fetch unpacks. It leaves the header as it was, and an answer in any other coding packed.
const UNPACKED_BY_FETCH: ReadonlySet<string> = new Set([
  'br',
  'deflate',
  'gzip',
  'x-gzip',
  'zstd',
]);

export interface HookAnswer {
  readonly status: number;
  readonly type: string;
  readonly packing: Packing;
  readonly bytes: Uint8Array;
  readonly isWhole: boolean;
  // Whoever fetched it says that something is wrong with it.
  readonly isDoubted: boolean;
}

export const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

// A character that the cut breaks is left out.
export const startOfBytes = (text: string): string =>
  new TextDecoder().decode(
    new TextEncoder().encode(text).subarray(0, MAX_STORED_BYTES),
    { stream: true },
  );

const codingsIn = (encoding: string): readonly string[] =>
  encoding
    .split(',')
    .map((each) => each.trim().toLowerCase())
    .filter((each) => each !== '');

const packingOf = (
  encoding: string,
  unpacked: ReadonlySet<string>,
): Packing => {
  const codings = codingsIn(encoding);

  if (codings.every((each) => each === 'identity')) {
    return 'none';
  }

  return codings.every((each) => unpacked.has(each)) ? 'unpacked' : 'packed';
};

// How Node's own unpacking names its errors: of zlib, zstd and brotli. A connection that is lost or too slow has others.
const UNPACKING_ERROR = /^(Z_|ZSTD_|ERR__ERROR_)/;

const isUnpackingError = (error: unknown): boolean => {
  const code = fieldOf(fieldOf(error, 'cause'), 'code');

  return typeof code === 'string' && UNPACKING_ERROR.test(code);
};

const readUpTo = async (
  most: number,
  response: Response,
): Promise<Pick<HookAnswer, 'bytes' | 'isWhole' | 'isDoubted'>> => {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let isDoubted = false;

  try {
    while (reader && size <= most) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      chunks.push(value);
      size += value.length;
    }
  } catch (error) {
    // The service did answer, so it is not asked again.
    if (!isUnpackingError(error)) {
      throw error;
    }

    isDoubted = true;
  } finally {
    await reader?.cancel().catch(() => {});
  }

  return {
    bytes: Buffer.concat(chunks).subarray(0, most),
    isWhole: size <= most,
    isDoubted,
  };
};

export const answerFetched = async (
  response: Response,
): Promise<HookAnswer> => ({
  ...(await readUpTo(MAX_READ_BYTES, response)),
  status: response.status,
  type: response.headers.get('content-type') ?? '',
  packing: packingOf(
    response.headers.get('content-encoding') ?? '',
    UNPACKED_BY_FETCH,
  ),
});

export const answerFromNetwork = (response: NetworkResponse): HookAnswer => ({
  status: response.status,
  type: response.headers['content-type'] ?? '',
  packing: packingOf(response.headers['content-encoding'] ?? '', new Set()),
  bytes: response.body,
  isWhole: !response.mayBeCut,
  isDoubted: nonEmpty(response.error),
});

// Proxies write a header twice at times, joined by a comma.
const claimsJson = (type: string): boolean =>
  type
    .split(',')
    .some((each) =>
      /^\s*(application|text)\/([\w.-]+\+)?json\s*(;|$)/i.test(each),
    );

const isUtf8 = (bytes: Uint8Array): boolean => {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);

    return true;
  } catch {
    return false;
  }
};

// What is stored of a text, and its value where it is JSON.
const storedOf = (
  shown: string,
  size: number,
): { readonly json: { readonly value: unknown } | null; kept: unknown } => {
  const value = parsed(shown);
  // The text stays a text where it is no JSON.
  const isStorable =
    value !== shown && !isDeeperThan(value, MOST_RECEIVED_LEVELS);

  return {
    json: isStorable ? { value } : null,
    kept: isStorable && size <= MAX_STORED_BYTES ? value : startOfBytes(shown),
  };
};

export const replyIn = (answer: HookAnswer, redact: Redact): HookReply => {
  const { bytes } = answer;
  const text = new TextDecoder().decode(bytes);
  // Before it is cut, so that no part of a secret is left at the end.
  const reply = HookReply.said({
    ...storedOf(redact(text), bytes.length),
    status: answer.status,
    text,
    isWhole: answer.isWhole,
    isDoubted: answer.isDoubted,
    isText: isUtf8(bytes),
    claimsJson: claimsJson(answer.type),
    packing: answer.packing,
  });

  // What nobody can read may have broken off anywhere, also inside a secret.
  return reply.unread === null
    ? reply
    : reply.keeping(storedOf(redact(text, { isCut: true }), bytes.length).kept);
};
