// A customer's Terraform file in many shapes, and Spotlight's edits of it, for the oracles of the config files.
import { HclStationSourceEdits } from '@configuration/infrastructure/terraform/hcl-station-source-edits';
import {
  CeilingRaise,
  type RaisedCeiling,
} from '@replays/domain/value-objects/ceiling-raise.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { ConfigurationStationSourceEditor } from '@replays/infrastructure/acl/configuration-station-source.editor';
import { z } from 'zod';

import { seen } from './histories';
import type { Files } from './terraform-answers';

export type Fields = Readonly<Record<string, unknown>>;

export interface Raise {
  readonly ceiling: RaisedCeiling;
  readonly onStation: boolean;
  readonly from: number | null;
  readonly to: number;
}

export type Request =
  | { readonly from: Fields; readonly to: Fields }
  | { readonly raise: Raise };

export const LINE = 'resource.spotlight_line.core_delivery:delivery';
export const STATION = `${LINE}/station:build`;

export const PROMPT = 'Build it.\n';

// What Spotlight applied last, which is what the file says.
export const APPLIED: Fields = {
  key: 'build',
  kind: 'work',
  harness: 'dev',
  model: 'sonnet',
  effort: 'low',
  profile: 'big',
  prompt: PROMPT,
  skills: ['careful', 'quick'],
  tools: ['github.comment'],
  decisions: true,
  memories: true,
  passesTo: [],
  judge: { claims: ['It builds.', 'It runs.'], passThreshold: 1, mustHold: [] },
};

export type Lines = Readonly<Record<string, string | null>>;

export interface Written {
  // The text of each value; null leaves the attribute out.
  readonly station?: Lines;
  readonly judge?: Lines;
  // Behind the last attribute of the station.
  readonly end?: string;
  readonly search?: string;
  // The search and replay_check blocks of the line.
  readonly line?: string;
  // The whole station, for one that is written in another shape.
  readonly whole?: string;
}

const STATION_LINES: Lines = {
  key: '"build"',
  kind: '"work"',
  harness: '"dev"',
  model: '"sonnet"',
  effort: '"low"',
  profile: 'spotlight_harness_profile.big.key',
  prompt: '"Build it.\\n"',
  // oxlint-disable-next-line no-template-curly-in-string -- what Terraform reads
  tools: '["${spotlight_integration.github.integration}.comment"]',
  skills: '[spotlight_skill.careful.key, "quick"]',
  decisions: 'true',
};

const JUDGE_LINES: Lines = { claims: '["It builds.", "It runs."]' };

const attributes = (lines: Lines, indent: string): string =>
  Object.entries(lines)
    .flatMap(([name, text]) =>
      text === null ? [] : [`${indent}${name} = ${text}\n`],
    )
    .join('');

// The station as people write it: uneven spaces, comments everywhere, a block in between.
const stationText = ({
  station,
  judge,
  end = '',
  search = 'ceiling = 2.5',
}: Written): string => `station   {   # the one that builds
    # key = "ship"
${attributes({ ...STATION_LINES, ...station }, '    ')}    memories=true//as always${end}

    judge {
${attributes({ ...JUDGE_LINES, ...judge }, '      ')}      # the last word
    }


    search {
      ${search}
    }
    # model = "haiku"
  }`;

const LINE_BLOCKS = `search {
    ceiling = 5 # a week
    monthly_ceiling = 100
  }
  replay_check {
    ceiling = 10
  }`;

const TRAP = `station {
    key = "build"
    model = "sonnet"
    prompt = "Build it.\\n"
  }`;

// Everything around the station that an edit could take for it, or touch by accident.
export const fileText = (written: Written): string => `# Ünicode 😀 e\u0301
resource "spotlight_team" "core" {
  key  = "core"
  name = "Core"   
}
resource "spotlight_team" "growth" { key = "growth" }
resource "spotlight_agent" "careful" { key = "reckless" }
resource "spotlight_agent" "big" { key = "huge" }
resource "spotlight_agent" "github" { integration = "gitlab" }
resource "spotlight_skill" "careful" { key = "careful" }
resource "spotlight_harness_profile" "big" {
  key = "big"
}
resource "spotlight_harness_profile" "core_small" {
  key = "small"
}
resource "spotlight_integration" "github" {
  integration = "github"
  definition  = { integration = "github" }
}

/* resource "spotlight_line" "core_delivery" {
  key = "delivery"
  ${TRAP}
} */
data "spotlight_line" "core_delivery" {
  team_id = spotlight_team.core.id
  key     = "delivery"
  ${TRAP}
}
resource "spotlight_agent" "core_delivery" {
  team_id = spotlight_team.core.id
  key     = "delivery"
  ${TRAP}
}
resource "spotlight_line" "growth_delivery" {
  team_id = spotlight_team.growth.id
  key     = "delivery"
  ${TRAP}
}
resource "spotlight_line" "core_other" {
  team_id = spotlight_team.core.id
  key     = "other"
  ${TRAP}
}


resource   "spotlight_line"   "core_delivery"   {
  team_id=spotlight_team.core.id
  key="delivery"
  name = "\${var.name} 😀" // the name
  ${written.line ?? LINE_BLOCKS}
  gate {
    key   = "build"
    model = "sonnet"
  }
  station {
    key    = "plan"
    kind   = "backlog"
    model  = "sonnet"
    prompt = <<EOT
  ${TRAP}
  \${var.more} %{ if var.on }on%{ endif } $\${x}
	
EOT
  }

  # ${TRAP.split('\n').join('\n  # ')}
  ${written.whole ?? stationText(written)}   # the end
  lifecycle { prevent_destroy = true }
}

output "last" { value = [ "a","b" , ] }`;

const skill = (team: string): string =>
  `resource "spotlight_skill" "${team}_new" {
  team_id = spotlight_team.${team}.id
  key     = "new"
}
`;

// Beside it: a skill of the team that new values name, behind one of another team. And one of a module below, which
// nothing here can name.
export const BESIDE: Files = {
  'spotlight/skills.tf': `${skill('growth')}${skill('core')}`,
  'spotlight/more/skills.tf': skill('core'),
};

const editor = new ConfigurationStationSourceEditor(
  new HclStationSourceEdits(),
);

const NAMES = z.array(z.string()).readonly();

// What came of an edit: the files to write, or why there is none and of which attribute.
const OUTCOME = z.union([
  z.object({
    files: z.record(z.string(), z.string()),
    unchecked: NAMES,
    drifted: NAMES,
    cautions: NAMES,
    // The files that stay behind, and the ones to read instead.
    left: z
      .array(z.tuple([z.string(), z.string(), z.string().nullable()]))
      .readonly(),
    // The comments that stood at one item of a list and now stand at another.
    moved: z
      .array(z.tuple([z.string(), z.string(), z.string(), z.string()]))
      .readonly(),
  }),
  z.object({ refused: z.string(), of: z.string().nullable() }),
]);

export type Outcome = z.infer<typeof OUTCOME>;

export const outcomeIn = (
  observations: Parameters<typeof seen>[0],
  checkpoint: string,
): Outcome | undefined =>
  OUTCOME.optional().parse(seen(observations, checkpoint));

const folderOf = (path: string): string =>
  path.slice(0, path.lastIndexOf('/') + 1);

// What the repository has and Spotlight does not read.
export interface Unread {
  // Other names for files.
  readonly links?: readonly string[];
  // Such as programs.
  readonly files?: readonly string[];
  // GitHub does not list every path.
  readonly isCut?: boolean;
  // Those that earlier edits made for the station.
  readonly made?: readonly string[];
}

export const asked = async (
  path: string,
  files: Files,
  request: Request,
  { links = [], files: unread = [], isCut = false, made = [] }: Unread = {},
): Promise<Outcome> => {
  const where = {
    file: { path, content: files[path] ?? '' },
    teamId: 'team-core',
    teamKey: 'core',
    lineKey: 'delivery',
    // As Spotlight reads them: what is in the folder of the edited file and below, without the file itself.
    configFiles: Object.entries(files).flatMap(([each, content]) =>
      each !== path && each.startsWith(folderOf(path)) && !unread.includes(each)
        ? [{ path: each, content }]
        : [],
    ),
    repositoryPaths: isCut
      ? null
      : [
          ...Object.keys(files).map((each) => ({ path: each, isLink: false })),
          ...links.map((each) => ({ path: each, isLink: true })),
        ],
  };

  const edited = await ('raise' in request
    ? editor.raised({
        ...where,
        stationKey: request.raise.onStation ? 'build' : null,
        raise: CeilingRaise.rehydrate({ ...request.raise, currency: 'USD' }),
      })
    : editor.edited({
        ...where,
        stationKey: 'build',
        madeFiles: made,
        seed: StationBlock.of(request.from),
        candidate: StationBlock.of(request.to),
      }));

  return edited.ok
    ? {
        files: Object.fromEntries(
          edited.files.map((each) => [each.path, each.content]),
        ),
        unchecked: edited.unchecked,
        drifted: edited.drifted.map((each) => each.field),
        cautions: edited.cautions,
        left: edited.leftFiles.map(({ field, path: old, instead }) => [
          field,
          old,
          instead,
        ]),
        moved: edited.movedComments.map(({ field, comment, was, now }) => [
          field,
          comment,
          was,
          now,
        ]),
      }
    : { refused: edited.reason.code, of: edited.reason.attribute };
};

// The text of a file, taken apart at « and »: every other part has to stay, in its order.
export const isKept = (content: string, parts: readonly string[]): boolean => {
  const kept = parts.filter((_each, at) => at % 2 === 0);
  const last = kept[kept.length - 1] ?? '';
  let at = 0;

  for (const [place, each] of kept.entries()) {
    const found =
      place === kept.length - 1
        ? content.length - last.length
        : content.indexOf(each, at);

    if (
      found < at ||
      !content.startsWith(each, found) ||
      (place === 0 && found > 0)
    ) {
      return false;
    }
    at = found + each.length;
  }

  return true;
};

// The same value with plain line breaks in its texts.
export const withoutCarriage = (value: unknown): unknown =>
  typeof value === 'string'
    ? value.replace(/\r\n/g, '\n')
    : Array.isArray(value)
      ? value.map(withoutCarriage)
      : value;
