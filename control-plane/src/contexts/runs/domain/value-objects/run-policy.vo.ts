export const RUN_ASKS = ['requester', 'recorded'] as const;

type RunAsks = (typeof RUN_ASKS)[number];

interface RunPolicyParts {
  readonly holdsTurn: boolean;
  readonly gated: boolean;
  readonly actsBeyondItself: boolean;
  readonly asks: RunAsks;
  readonly listed: boolean;
  readonly exclusive: boolean;
  // A run that meets its model account's usage limit, or whose credential the provider rejects, waits on the queue while its harness is held and runs again, rather than failing (R11-P3-4, R11-P3-14).
  readonly waitsOutHolds: boolean;
}

export class RunPolicy implements RunPolicyParts {
  private constructor(
    readonly holdsTurn: boolean,
    readonly gated: boolean,
    readonly actsBeyondItself: boolean,
    readonly asks: RunAsks,
    readonly listed: boolean,
    readonly exclusive: boolean,
    readonly waitsOutHolds: boolean,
  ) {}

  static of(parts: RunPolicyParts): RunPolicy {
    return new RunPolicy(
      parts.holdsTurn,
      parts.gated,
      parts.actsBeyondItself,
      parts.asks,
      parts.listed,
      parts.exclusive,
      parts.waitsOutHolds,
    );
  }

  get parts(): RunPolicyParts {
    return {
      holdsTurn: this.holdsTurn,
      gated: this.gated,
      actsBeyondItself: this.actsBeyondItself,
      asks: this.asks,
      listed: this.listed,
      exclusive: this.exclusive,
      waitsOutHolds: this.waitsOutHolds,
    };
  }
}
