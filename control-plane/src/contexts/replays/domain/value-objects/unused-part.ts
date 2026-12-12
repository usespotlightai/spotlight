// A skill or tool its pattern proved no run used: its fix may remove it.
export interface UnusedPart {
  readonly part: 'skill' | 'tool';
  readonly name: string;
}

export const provedUnused = (
  unused: readonly UnusedPart[],
  part: string,
  name: string | null,
): boolean =>
  name !== null &&
  unused.some((each) => each.part === part && each.name === name);
