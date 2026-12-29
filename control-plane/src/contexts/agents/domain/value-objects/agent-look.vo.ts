import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';

export const AGENT_SHAPES = [
  'flower',
  'diamond',
  'square',
  'clover',
  'star',
] as const;

export type AgentShape = (typeof AGENT_SHAPES)[number];

export const AGENT_COLORS = [
  'amber',
  'red',
  'blue',
  'green',
  'purple',
  'pink',
  'teal',
  'orange',
  'brown',
] as const;

export type AgentColor = (typeof AGENT_COLORS)[number];

const oneOf = <T extends string>(
  choices: readonly T[],
  raw: string,
  field: 'shape' | 'color',
): T => {
  const chosen = choices.find((each) => each === raw);

  if (chosen === undefined) {
    throw new InvalidAgentError(
      ['avatar', field],
      `must be one of ${choices.join(', ')}`,
    );
  }

  return chosen;
};

const unused = <T extends string>(
  choices: readonly [T, ...(readonly T[])],
  used: readonly T[],
): T => choices.find((each) => !used.includes(each)) ?? choices[0];

/** The shape and the color of an agent's avatar. */
export class AgentLook {
  private readonly kind = 'agent-look';

  private constructor(
    readonly shape: AgentShape,
    readonly color: AgentColor,
  ) {}

  static of(raw: { shape: string; color: string }): AgentLook {
    return new AgentLook(
      oneOf(AGENT_SHAPES, raw.shape, 'shape'),
      oneOf(AGENT_COLORS, raw.color, 'color'),
    );
  }

  /** One that differs from these as far as there are shapes and colors left. */
  static unlike(others: readonly AgentLook[]): AgentLook {
    return new AgentLook(
      unused(
        AGENT_SHAPES,
        others.map((each) => each.shape),
      ),
      unused(
        AGENT_COLORS,
        others.map((each) => each.color),
      ),
    );
  }

  equals(other: AgentLook): boolean {
    return (
      other instanceof AgentLook &&
      this.shape === other.shape &&
      this.color === other.color
    );
  }
}
