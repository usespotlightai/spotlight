/** What the exported Terraform calls the resource with these keys, so that whatever suggests Terraform refers to it. */
export const terraformNameOf = (...keys: readonly string[]): string => {
  const joined = keys.join('_');

  return /^[A-Za-z_]/.test(joined) ? joined : `_${joined}`;
};

const OF_THE_TEAM = 'team';

/** A team's own memories are named after "team". A line of that key takes one more underscore, which no key has. */
export const terraformMemoriesNameOf = (
  teamKey: string,
  line: string | null,
  station: string | null,
): string => {
  if (station !== null && line !== null) {
    return terraformNameOf(teamKey, line, station);
  }

  return line === OF_THE_TEAM
    ? terraformNameOf(teamKey, '', line)
    : terraformNameOf(teamKey, line ?? OF_THE_TEAM);
};
