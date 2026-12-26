import type { ExportableResourceDto } from '@configuration/application/dto/exportable-configuration.dto';
import { workspaceTerraform } from '@configuration/presentation/terraform/terraform-configuration';
import { memoryHcl } from '@memory/application/rendering/memory-hcl';
import { describe, expect, it } from 'vitest';

import { blocksIn, type WrittenBlock } from './terraform-modules';

const TEAMS = ['core', '3d', 'core-platform', 'core-team', 'a--b', 'team', '7'];
const LINES = [null, 'delivery', 'team', '3d', 'bug-fix', 'line'];
const STATIONS = ['build', 'team', '2nd-look'];

const PLACES = TEAMS.flatMap((teamKey) =>
  LINES.flatMap((line) =>
    [null, ...(line === null ? [] : STATIONS)].map((station) => ({
      teamKey,
      line,
      station,
    })),
  ),
);

const NAMES = ['upload-retries', 'upload_retries', '3-retries', '7'];

type Place = (typeof PLACES)[number];

const exportedOf = (place: Place, name: string) => {
  const address = [place.teamKey, place.line, place.station]
    .filter((each) => each !== null)
    .join('/');
  const resources: readonly ExportableResourceDto[] = [
    {
      kind: 'team',
      ownedBy: 'workspace',
      id: 'team_1',
      address: place.teamKey,
      key: place.teamKey,
      name: 'A team',
    },
    {
      kind: 'memory-set',
      ownedBy: 'team',
      id: 'memories_1',
      address,
      ...place,
      source: null,
      files: { [name]: 'Uploads retry.\n' },
    },
  ];

  return workspaceTerraform({
    workspaceId: 'ws_1',
    workspaceSlug: 'acme',
    provider: {
      source: 'usespotlightai/spotlight',
      version: '0.1.0',
      url: 'https://spotlight.acme.dev',
    },
    resources,
  })
    .filter(({ path }) => path.endsWith('.tf'))
    .flatMap(({ content }) => blocksIn(content));
};

const memoriesIn = (blocks: readonly WrittenBlock[]) =>
  blocks.filter(({ labels }) => labels[0] === 'spotlight_memories');

// The export refers to the line where it has it, spotlight_line.core_delivery.key, and the suggestion always writes its
// key. Terraform takes both, so only places whose line is not exported are compared.
describe('the Terraform suggested for a proposed memory', () => {
  it.each([
    ['core', null, null, 'core_team', 'core'],
    ['core', 'team', null, 'core__team', 'core'],
    ['core', 'team', 'build', 'core_team_build', 'core'],
    ['web-app', 'my-line', 'qa', 'web-app_my-line_qa', 'web-app'],
    ['3d', 'print', null, '_3d_print', '_3d'],
  ])('calls that of %s, %s, %s %s', (teamKey, line, station, name, team) => {
    const suggested = memoryHcl({ teamKey, line, station }, 'retries', false);

    expect(suggested).toContain(`resource "spotlight_memories" "${name}" {\n`);
    expect(suggested).toContain(`  team_id = spotlight_team.${team}.id\n`);
  });

  it.each(PLACES)(
    'is the memory set that the export has for $teamKey, $line, $station',
    (place) => {
      for (const name of NAMES) {
        const suggested = memoriesIn(blocksIn(memoryHcl(place, name, false)));

        expect(suggested).toHaveLength(1);
        expect(suggested).toEqual(memoriesIn(exportedOf(place, name)));
      }
    },
  );

  it('names a file that Terraform reads as a name also when it starts with a digit', () => {
    expect(
      memoryHcl(
        { teamKey: 'core', line: null, station: null },
        '3-retries',
        true,
      ),
    ).toBe(`"3-retries" = file("\${path.module}/memory/core/3-retries.md")`);
  });
});
