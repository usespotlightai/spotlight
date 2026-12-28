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

export type Unread = 'cut-short' | 'unreadable';

// Neither is tried again: the service did answer, and would say the same.
const UNREAD_CODES = {
  'cut-short': 'too-large',
  unreadable: 'errored',
} as const satisfies Record<Unread, HookFailureCode>;

const sameBody = (one: unknown, other: unknown): boolean =>
  isJsonValue(one) && isJsonValue(other) ? sameJson(one, other) : one === other;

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
