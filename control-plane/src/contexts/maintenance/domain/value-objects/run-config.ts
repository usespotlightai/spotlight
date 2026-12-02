/** A skill that a station enables for its agent: its key, and a hash of its files. */
interface RunConfigSkill {
  readonly key: string;
  readonly hash: string;
}

/**
 * The station config that a run used, by the parts that the files of a config fix can feed.
 * - prompt: the instructions for the agent, usually read from a file next to the Terraform.
 * - skills: the skills the station enables, each read from a folder of files.
 * - settings: everything else the Terraform sets for the agent (harness, model, effort, profile, image, repositories, tools, decisions and memories), as one text that is the same exactly when they are.
 */
export interface RunConfig {
  readonly prompt: string | null;
  readonly skills: readonly RunConfigSkill[];
  readonly settings: string;
}

/**
 * A part of a station config that a config fix changed.
 * - skill: the files of one skill.
 * - prompt: the prompt of the station.
 * - settings: what the Terraform itself sets, including which skills the station enables.
 */
export const CONFIG_FIX_PART_KINDS = ['skill', 'prompt', 'settings'] as const;

export type ConfigFixPartKind = (typeof CONFIG_FIX_PART_KINDS)[number];

export type ConfigFixPart =
  | { readonly kind: 'skill'; readonly key: string }
  | { readonly kind: 'prompt' }
  | { readonly kind: 'settings' };
