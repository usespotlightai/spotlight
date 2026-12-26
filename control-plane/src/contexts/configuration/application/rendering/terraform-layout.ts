import type { ExportableResourceDto } from '@configuration/application/dto/exportable-configuration.dto';

export const TERRAFORM_PROVIDER = 'spotlight';

const TYPE_NAMES: Readonly<Record<string, string>> = {
  'memory-set': 'memories',
};

export const terraformTypeOf = (kind: string): string =>
  `${TERRAFORM_PROVIDER}_${TYPE_NAMES[kind] ?? kind.replaceAll('-', '_')}`;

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

export const terraformAttributeOf = (field: string): string =>
  field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

export const stationFileOf = (
  teamKey: string,
  lineKey: string,
  stationKey: string,
  field = 'prompt',
): string =>
  `prompts/${teamKey}/${lineKey}/${stationKey}${field === 'prompt' ? '' : `.${field}`}.md`;

export const TERRAFORM_FILE = 'terraform.tf';

export const IMPORTS_FILE = 'imports.tf';

export const VARIABLES_FILE = 'variables.tf';

export const terraformFileOf = (resource: ExportableResourceDto): string => {
  switch (resource.kind) {
    case 'workspace':
    case 'oidc-trust':
      return 'workspace.tf';
    case 'secret':
      return 'secrets.tf';
    case 'runner-trust':
    case 'egress':
    case 'runner-pool':
    case 'workspace-runners':
      return 'runners.tf';
    case 'team':
      return `team-${resource.key}.tf`;
    case 'team-judge':
      return `team-${resource.teamKey}.tf`;
    case 'line':
      return `line-${resource.teamKey}-${resource.key}.tf`;
    case 'integration':
      return `integration-${resource.teamKey}-${resource.integration}.tf`;
    case 'skill':
      return `skills-${resource.teamKey}.tf`;
    case 'memory-set':
      return `memories-${resource.teamKey}.tf`;
    case 'hook':
      return `hooks-${resource.teamKey}.tf`;
    case 'harness-profile':
      return `profiles-${resource.teamKey}.tf`;
  }
};
