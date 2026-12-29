/** A routine as Terraform declares it. Either `cron` and `timezone`, or `on`, says what wakes the agent. */
export interface AgentRoutineRecord {
  readonly key: string;
  readonly cron: string | null;
  readonly timezone: string | null;
  readonly on: string | null;
  readonly match: Readonly<Record<string, string>>;
  readonly instruction: string;
}

/** Everything that Terraform declares of an agent. */
export interface AgentRecord {
  readonly id: string;
  readonly version: number;
  readonly teamId: string;
  readonly key: string;
  readonly name: string;
  readonly role: string;
  readonly avatar: { readonly shape: string; readonly color: string };
  readonly prompt: string;
  readonly harness: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  // Null for every repository of its team.
  readonly repositories: readonly string[] | null;
  readonly tools: readonly string[];
  readonly tasks: {
    // The keys of the lines it starts tasks on.
    readonly lines: readonly string[];
    readonly file: string;
    readonly maxOpen: number;
  };
  // In whole US dollars.
  readonly monthlyCeiling: number;
  readonly routines: readonly AgentRoutineRecord[];
  readonly managedBy: 'app' | 'terraform';
}
