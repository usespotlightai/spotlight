import type {
  HarnessProtocol,
  RunCommand,
  SessionOption,
} from '@runs/domain/value-objects/run-spec.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

export class HarnessCommand {
  private constructor(
    readonly executable: string,
    readonly args: readonly string[],
    readonly protocol: HarnessProtocol | null,
    readonly env: Readonly<Record<string, string>>,
    readonly sessionOptions: readonly SessionOption[],
    readonly priceProbe: readonly string[],
  ) {}

  static of(input: {
    executable: string;
    args?: readonly string[];
    protocol?: HarnessProtocol;
    env?: Readonly<Record<string, string>>;
    sessionOptions?: readonly SessionOption[];
    priceProbe?: readonly string[];
  }): HarnessCommand {
    const executable = input.executable.trim();

    if (executable.length === 0) {
      throw new InconsistentStateError(
        'harness command',
        'must name an executable',
      );
    }

    const sessionOptions = (input.sessionOptions ?? []).map(
      ({ id, value, optional }) => ({
        id: id.trim(),
        value: value.trim(),
        ...(optional ? { optional: true } : {}),
      }),
    );

    if (sessionOptions.some(({ id, value }) => !id || !value)) {
      throw new InconsistentStateError(
        'harness command',
        'must name each session option and its value',
      );
    }

    return new HarnessCommand(
      executable,
      [...(input.args ?? [])],
      input.protocol ?? null,
      { ...input.env },
      sessionOptions,
      [...(input.priceProbe ?? [])],
    );
  }

  started(also: Readonly<Record<string, string>> = {}): RunCommand {
    const env = { ...this.env, ...also };

    return {
      executable: this.executable,
      args: [...this.args],
      ...(this.protocol ? { protocol: this.protocol } : {}),
      ...(Object.keys(env).length > 0 ? { env } : {}),
      ...(this.sessionOptions.length > 0
        ? { sessionOptions: this.sessionOptions.map((each) => ({ ...each })) }
        : {}),
      ...(this.priceProbe.length > 0
        ? { priceProbe: [...this.priceProbe] }
        : {}),
    };
  }

  equals(other: HarnessCommand): boolean {
    const named = Object.keys(this.env);

    return (
      this.executable === other.executable &&
      this.protocol === other.protocol &&
      this.args.length === other.args.length &&
      this.args.every((arg, at) => arg === other.args[at]) &&
      this.priceProbe.length === other.priceProbe.length &&
      this.priceProbe.every((part, at) => part === other.priceProbe[at]) &&
      named.length === Object.keys(other.env).length &&
      named.every((name) => this.env[name] === other.env[name]) &&
      this.sessionOptions.length === other.sessionOptions.length &&
      this.sessionOptions.every(
        (option, at) =>
          option.id === other.sessionOptions[at]?.id &&
          option.value === other.sessionOptions[at]?.value &&
          Boolean(option.optional) ===
            Boolean(other.sessionOptions[at]?.optional),
      )
    );
  }
}
