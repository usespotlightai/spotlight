import {
  HookFailure,
  type HookFailureCode,
} from '@integrations/domain/value-objects/hook-failure.vo';
import { startOf } from '@shared-kernel/domain/cut';
import { isJsonValue, sameJson } from '@shared-kernel/domain/json-value';

const isRecord = (body: unknown): body is Readonly<Record<string, unknown>> =>
  typeof body === 'object' && body !== null && !Array.isArray(body);

const MAX_DENY_REASON = 16 * 1024;

const NO_REASON = 'The hook gave no reason.';

// Whether the answer names a coding such as gzip, and whether somebody unpacked it.
export type Packing = 'none' | 'unpacked' | 'packed';

/** What was found out about an answer. */
export interface Said {
  readonly status: number;
  // As it came, with whatever secrets the service sent back.
  readonly text: string;
  // What it says as JSON, without secrets. Null where it is no JSON.
  readonly json: { readonly value: unknown } | null;
  readonly kept: unknown;
  readonly isWhole: boolean;
  // Whoever fetched it says that something is wrong with it.
  readonly isDoubted: boolean;
  readonly isText: boolean;
  readonly claimsJson: boolean;
  readonly packing: Packing;
}

export type Unread = 'cut-short' | 'unreadable';

// Neither is tried again: the service did answer, and would say the same.
const UNREAD_CODES = {
  'cut-short': 'too-large',
  unreadable: 'errored',
} as const satisfies Record<Unread, HookFailureCode>;

const sameBody = (one: unknown, other: unknown): boolean =>
  isJsonValue(one) && isJsonValue(other) ? sameJson(one, other) : one === other;

const NULS = /\0/g;

const DENY_AS_KEY = /["']deny["']\s*:/;

// An answer without a word is consent. One that was packed is not: what is cut inside its packing unpacks to nothing.
const isEmptyOnPurpose = ({ status, packing }: Said): boolean =>
  packing === 'none' || status === 204;

// Words such as "ok" are consent. What was meant as JSON is not, as it may be a denial that nobody can read.
const isPlainWords = ({ text, isText, claimsJson, packing }: Said): boolean => {
  // Text in UTF-16 has one next to each letter.
  const words = text.replace(NULS, '');

  return (
    isText &&
    !claimsJson &&
    packing !== 'packed' &&
    !/^\s*[{[]/.test(words) &&
    !DENY_AS_KEY.test(words)
  );
};

const isReadable = (said: Said): boolean => {
  if (said.isDoubted) {
    return false;
  }

  if (said.json !== null) {
    return true;
  }

  return said.text.trim() === '' ? isEmptyOnPurpose(said) : isPlainWords(said);
};

export class HookReply {
  private constructor(
    readonly status: number | null,
    // The whole answer. It decides about the event.
    readonly body: unknown,
    // What is stored of it, and what later steps read.
    readonly kept: unknown,
    // Why the answer says nothing sure about the event.
    readonly unread: Unread | null,
  ) {}

  static said(said: Said): HookReply {
    if (!said.isWhole) {
      return HookReply.cutShort(said.status, said.kept);
    }

    return isReadable(said)
      ? HookReply.answered(
          said.status,
          said.json === null ? said.kept : said.json.value,
          said.kept,
        )
      : HookReply.unreadable(said.status, said.kept);
  }

  static answered(
    status: number,
    body: unknown,
    kept: unknown = body,
  ): HookReply {
    return new HookReply(status, body, kept, null);
  }

  // An answer that goes on after the part that was read. The rest may deny the event.
  static cutShort(status: number, kept: unknown): HookReply {
    return new HookReply(status, null, kept, 'cut-short');
  }

  // An answer that nobody can read. It may deny the event.
  static unreadable(status: number, kept: unknown): HookReply {
    return new HookReply(status, null, kept, 'unreadable');
  }

  static unanswered(): HookReply {
    return new HookReply(null, null, null, null);
  }

  /** The same answer, with something else stored of it. */
  keeping(kept: unknown): HookReply {
    return new HookReply(this.status, this.body, kept, this.unread);
  }

  get succeeded(): boolean {
    return this.status !== null && this.status >= 200 && this.status < 300;
  }

  get denyReason(): string | null {
    if (!this.succeeded || !isRecord(this.body)) {
      return null;
    }

    const { deny } = this.body;

    // Whoever writes anything else there means to deny.
    if (deny === undefined || deny === null || deny === false || deny === '') {
      return null;
    }

    return typeof deny === 'string' && deny.trim()
      ? startOf(deny.trim(), MAX_DENY_REASON)
      : NO_REASON;
  }

  failure(reason: string): HookFailure | null {
    if (this.succeeded) {
      return this.unread && HookFailure.of(UNREAD_CODES[this.unread], reason);
    }

    return this.status === null
      ? HookFailure.of('unreachable', reason)
      : HookFailure.answered(this.status, reason);
  }

  equals(other: HookReply): boolean {
    return (
      this.status === other.status &&
      this.unread === other.unread &&
      sameBody(this.body, other.body) &&
      sameBody(this.kept, other.kept)
    );
  }
}
