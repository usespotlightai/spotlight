/** The ids of the shown stacks still to be drafted, which may be held until someone looks. */
export const generatingOf = (
  stacks: readonly { readonly id: string; readonly state: string }[],
): string[] =>
  stacks.filter((each) => each.state === 'generating').map((each) => each.id);
