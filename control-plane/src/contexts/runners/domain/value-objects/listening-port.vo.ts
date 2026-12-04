import { InvalidListeningPortError } from '@runners/domain/exceptions/invalid-listening-port.error';

const MAX_TEXT = 512;

const MAX_ARGUMENTS = 64;

const MAX_TITLE = 120;

const bounded = (field: string, value: string): string => {
  const trimmed = value.trim();

  if (trimmed.length > MAX_TEXT) {
    throw new InvalidListeningPortError(
      field,
      `is longer than ${MAX_TEXT} characters`,
    );
  }

  return trimmed;
};

export class ListeningPort {
  private constructor(
    readonly port: number,
    readonly address: string,
    readonly process: string,
    readonly command: readonly string[],
    readonly cwd: string,
    readonly title: string | null,
  ) {}

  static isNumber(port: number): boolean {
    return Number.isInteger(port) && port >= 1 && port <= 65_535;
  }

  static numberOf(port: number): number {
    if (!ListeningPort.isNumber(port)) {
      throw new InvalidListeningPortError(
        'number',
        `must be a whole number from 1 to 65535, not ${port}`,
      );
    }

    return port;
  }

  static of(input: {
    port: number;
    address: string;
    process: string;
    command: readonly string[];
    cwd: string;
    title?: string | null;
  }): ListeningPort {
    ListeningPort.numberOf(input.port);

    if (input.command.length > MAX_ARGUMENTS) {
      throw new InvalidListeningPortError(
        'command',
        `has more than ${MAX_ARGUMENTS} arguments`,
      );
    }

    const address = bounded('address', input.address);

    if (address.length === 0) {
      throw new InvalidListeningPortError('address', 'is empty');
    }

    const trimmed = input.title?.trim() ?? '';
    const title = trimmed.length > 0 ? trimmed : null;

    if (title !== null && Array.from(title).length > MAX_TITLE) {
      throw new InvalidListeningPortError(
        'title',
        `is longer than ${MAX_TITLE} characters`,
      );
    }

    return new ListeningPort(
      input.port,
      address,
      bounded('process', input.process),
      input.command.map((each) => bounded('command', each)),
      bounded('cwd', input.cwd),
      title,
    );
  }

  equals(other: ListeningPort): boolean {
    return (
      this.port === other.port &&
      this.address === other.address &&
      this.process === other.process &&
      this.cwd === other.cwd &&
      this.title === other.title &&
      this.command.length === other.command.length &&
      this.command.every((each, at) => each === other.command[at])
    );
  }
}
