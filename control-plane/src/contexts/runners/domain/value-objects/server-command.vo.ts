import { InvalidListeningPortError } from '@runners/domain/exceptions/invalid-listening-port.error';

/** The most characters of a command that Spotlight keeps, with one more for the end of each argument. */
export const MAX_COMMAND = 16_384;

const SHA256_HEX = /^[0-9a-f]{64}$/;

const lengthOf = (command: readonly string[]): number =>
  command.reduce((sum, each) => sum + each.length + 1, 0);

/**
 * The arguments a server started with. A longer command keeps no arguments, only its digest: a kept server starts again
 * from its arguments, so part of them would start something else, and the digest still tells two servers apart.
 */
export class ServerCommand {
  private constructor(
    readonly args: readonly string[],
    readonly digest: string | null,
  ) {}

  static of(args: readonly string[], digest: string | null): ServerCommand {
    const trimmed = args.map((each) => each.trim());

    if (lengthOf(trimmed) > MAX_COMMAND) {
      throw new InvalidListeningPortError(
        'command',
        `is longer than ${MAX_COMMAND} characters`,
      );
    }

    if (digest !== null && !SHA256_HEX.test(digest)) {
      throw new InvalidListeningPortError(
        'command',
        'has a digest that is not a SHA-256 one',
      );
    }

    if (digest !== null && trimmed.length > 0) {
      throw new InvalidListeningPortError(
        'command',
        'has both arguments and a digest',
      );
    }

    return new ServerCommand(trimmed, digest);
  }

  static reported(
    args: readonly string[],
    sha256: (text: string) => string,
  ): ServerCommand {
    const trimmed = args.map((each) => each.trim());

    return lengthOf(trimmed) > MAX_COMMAND
      ? new ServerCommand([], sha256(JSON.stringify(trimmed)))
      : new ServerCommand(trimmed, null);
  }

  equals(other: ServerCommand): boolean {
    return (
      this.digest === other.digest &&
      this.args.length === other.args.length &&
      this.args.every((each, at) => each === other.args[at])
    );
  }
}
