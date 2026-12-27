import { AGENT_COLORS, AGENT_SHAPES, type AgentLook } from '@/lib/agent-avatar';

export type AgentDraft = {
  readonly name: string;
  readonly role: string;
  readonly look: AgentLook;
};

export const LONGEST_AGENT_NAME = 24;

export const LONGEST_AGENT_ROLE = 80;

export const MOST_AGENTS = 10;

// One word that starts with a letter, so that people can tag it: @Juno.
export const sanitizeAgentName = (value: string): string =>
  value.replace(/[^\p{L}\p{M}\p{N}-]/gu, '').replace(/^\P{L}+/u, '');

// Words that already mean something in a tag.
const RESERVED: ReadonlySet<string> = new Set([
  'spotlight',
  'here',
  'channel',
  'everyone',
]);

export const nameReserved = (name: string): boolean =>
  RESERVED.has(name.toLowerCase());

export const nameTaken = (name: string, taken: readonly string[]): boolean =>
  taken.some((each) => each.toLowerCase() === name.toLowerCase());

const firstFree = <T extends string>(
  choices: readonly [T, ...(readonly T[])],
  used: ReadonlySet<string>,
): T => choices.find((each) => !used.has(each)) ?? choices[0];

// Starts with a look that no other agent has yet.
export const newAgentDraft = (looks: readonly AgentLook[]): AgentDraft => ({
  name: '',
  role: '',
  look: {
    shape: firstFree(AGENT_SHAPES, new Set(looks.map((look) => look.shape))),
    color: firstFree(AGENT_COLORS, new Set(looks.map((look) => look.color))),
  },
});
