import {
  BadRequestException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { hasMoreValuesThan } from '@platform/json/json-values';

const UTF_8 = 'utf-8';

const decoderOf = (charset: string): TextDecoder => {
  try {
    if (charset.startsWith('utf-')) {
      return new TextDecoder(charset);
    }
  } catch {
    // Answered as any other charset that cannot be read.
  }

  throw new UnsupportedMediaTypeException(
    `unsupported charset "${charset.toUpperCase()}"`,
  );
};

/** The JSON of a request that nothing has read yet, as reading it takes far more time and memory than receiving it. */
export class UnreadJson {
  readonly #decoder: TextDecoder;

  #read: object | null = null;

  constructor(
    readonly bytes: Uint8Array,
    private readonly charset: string,
  ) {
    this.#decoder = decoderOf(charset);
  }

  static canRead(charset: string): void {
    decoderOf(charset);
  }

  hasMoreValuesThan(most: number): boolean {
    return hasMoreValuesThan(
      this.charset === UTF_8 ? this.bytes : Buffer.from(this.text()),
      most,
    );
  }

  read(): unknown {
    this.#read ??= this.objectOrList();

    return this.#read;
  }

  private objectOrList(): object {
    const text = this.text();

    if (text === '') {
      return {};
    }

    const value = this.parsed(text);

    if (typeof value !== 'object' || value === null) {
      throw new BadRequestException('The body must be a JSON object or list.');
    }

    return value;
  }

  private parsed(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : undefined,
      );
    }
  }

  private text(): string {
    return this.#decoder.decode(this.bytes);
  }
}
