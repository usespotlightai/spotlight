import { InvalidNetworkCallError } from '@runs/domain/exceptions/invalid-network-call.error';
import { startOf } from '@shared-kernel/domain/cut';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { type Redact, redacting } from '@shared-kernel/domain/secrets-in-text';

// A host sends no more of an answer than this, and does not say that there was more.
const MAX_BODY_BYTES = 256 * 1024;

const MAX_ERROR = 1_000;

const SPACE = 0x20;

// Read as Latin-1, any bytes come back as they were.
const asLatin1 = (bytes: Uint8Array): string =>
  Buffer.from(bytes).toString('latin1');

export class NetworkResponse {
  private constructor(
    readonly status: number,
    readonly headers: Readonly<Record<string, string>>,
    readonly body: Uint8Array,
    readonly ms: number,
    readonly error: string | null,
  ) {}

  get mayBeCut(): boolean {
    return this.body.byteLength >= MAX_BODY_BYTES;
  }

  // A service can send back what the request was signed with.
  without(secrets: readonly string[]): NetworkResponse {
    if (secrets.length === 0) {
      return this;
    }

    const redact = redacting(secrets);
    const redactBytes = redacting([
      ...secrets,
      ...secrets.map((each) => asLatin1(new TextEncoder().encode(each))),
    ]);
    const body = new Uint8Array(
      Buffer.from(
        redactBytes(asLatin1(this.body), { isCut: this.mayBeCut }),
        'latin1',
      ),
    );

    if (this.mayBeCut && body.byteLength < MAX_BODY_BYTES) {
      // Its length is what says that it may be cut.
      const filled = new Uint8Array(MAX_BODY_BYTES).fill(SPACE);
      filled.set(body);

      return this.with(filled, redact);
    }

    return this.with(body, redact);
  }

  private with(body: Uint8Array, redact: Redact): NetworkResponse {
    return new NetworkResponse(
      this.status,
      Object.fromEntries(
        Object.entries(this.headers).map(([name, value]) => [
          name,
          redact(value),
        ]),
      ),
      body.slice(0, MAX_BODY_BYTES),
      this.ms,
      this.error === null
        ? null
        : redact(this.error, { isCut: this.error.length >= MAX_ERROR }),
    );
  }

  static of(input: {
    status: number;
    headers?: Readonly<Record<string, string>>;
    body?: Uint8Array;
    ms: number;
    error?: string | null;
  }): NetworkResponse {
    if (
      !Number.isInteger(input.status) ||
      input.status < 0 ||
      input.status > 599
    ) {
      throw new InvalidNetworkCallError(
        `status must be an HTTP status, or 0 for no response, not ${input.status}`,
      );
    }

    if (!Number.isInteger(input.ms) || input.ms < 0) {
      throw new InvalidNetworkCallError(
        `duration must be a whole number of milliseconds, not ${input.ms}`,
      );
    }

    const written = startOf(input.error?.trim() ?? '', MAX_ERROR);
    const error = !nonEmpty(written) ? null : written;

    if (input.status === 0 && error === null) {
      throw new InvalidNetworkCallError('with no response must say why');
    }

    return new NetworkResponse(
      input.status,
      { ...input.headers },
      (input.body ?? new Uint8Array()).slice(0, MAX_BODY_BYTES),
      input.ms,
      error,
    );
  }
}
