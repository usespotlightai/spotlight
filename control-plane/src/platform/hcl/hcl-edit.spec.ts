import { listWithComments } from '@platform/hcl/hcl-comments';
import {
  editedHclBlock,
  type HclBlockEdit,
  type HclField,
  type HclGuardedBlock,
  type HclReferenceRule,
} from '@platform/hcl/hcl-edit';
import { parsedHcl } from '@platform/hcl/hcl.parse';
import {
  formattedByTerraform,
  TERRAFORM_INSTALLED,
} from '@platform/hcl/terraform-cli.fake-spec';
import { describe, expect, it } from 'vitest';

const LINES = `# The core team's delivery line.
resource "spotlight_skill" "core_grafana" {
  team_id = spotlight_team.core.id
  key     = "grafana"
}

resource "spotlight_skill" "core_oncall" {
  team_id = spotlight_team.core.id
  key     = "oncall"
}

resource "spotlight_integration" "core_linear" {
  team_id = spotlight_team.core.id
  definition = {
    integration = "linear"
  }
}

resource "spotlight_line" "core_delivery" {
  team_id = spotlight_team.core.id # owned by core
  key     = "delivery"
  name    = "Delivery"

  /* the backlog keeps
     whatever comes in */
  station {
    key    = "backlog"
    name   = "Backlog"
    kind   = "backlog"
    prompt = file("\${path.module}/prompts/shared.md")
  }

  station {
    key       = "build"
    name      = "Build"
    kind      = "work"
    harness   = "claude-code" // the harness we trust
    model     = "sonnet"
    prompt    = file("\${path.module}/prompts/shared.md")
    tools     = ["\${spotlight_integration.core_linear.integration}.comment", "github.comment"]
    skills    = [spotlight_skill.core_grafana.key]
    check     = "npm test"
    passes_to = ["completed"]

    judge {
      rubric         = file("\${path.module}/judges/good.md")
      pass_threshold = 0.6
    }
  }

  station {
    key    = "polish"
    name   = "Polish"
    kind   = "work"
    prompt = <<-EOT
      Polish it.
        Then stop.
      EOT
    effort = var.effort
  }
}

resource "spotlight_line" "review" {
  key  = "review"
  name = "Review"
}
`;

const FILES: Readonly<Record<string, string>> = {
  'teams/core/prompts/shared.md': 'Build it.\n',
  'teams/core/judges/good.md': 'Good runs ship.\n',
};

const SKILLS: HclReferenceRule = {
  type: 'spotlight_skill',
  attribute: 'key',
  storedAt: 'key',
  suffixed: false,
};

const TOOLS: HclReferenceRule = {
  type: 'spotlight_integration',
  attribute: 'integration',
  storedAt: 'definition.integration',
  suffixed: true,
};

const BUILD = {
  harness: 'claude-code',
  model: 'sonnet',
  effort: null,
  prompt: 'Build it.\n',
  tools: ['linear.comment', 'github.comment'],
  skills: ['grafana'],
  check: 'npm test',
  passes_to: ['completed'],
} as const;

const UNSET: Readonly<Record<string, HclField['unset']>> = {
  tools: [],
  skills: [],
  passes_to: [],
};

const JUDGE: HclGuardedBlock = {
  type: 'judge',
  expected: { rubric: 'Good runs ship.\n', pass_threshold: 0.6 },
};

const fieldsOf = (
  expected: Readonly<Record<string, HclField['expected']>>,
  desired: Readonly<Record<string, HclField['expected']>> = {},
  station = 'build',
): readonly HclField[] =>
  [...new Set([...Object.keys(expected), ...Object.keys(desired)])].map(
    (name) => ({
      name,
      expected: expected[name] ?? UNSET[name] ?? null,
      desired:
        name in desired
          ? (desired[name] ?? null)
          : (expected[name] ?? UNSET[name] ?? null),
      unset: UNSET[name] ?? null,
      ...(name === 'skills' ? { references: SKILLS } : {}),
      ...(name === 'tools' ? { references: TOOLS } : {}),
      ...(name === 'prompt'
        ? { freshFile: `prompts/core/delivery/${station}.md` }
        : {}),
    }),
  );

const ownedBy = (key: string): HclBlockEdit['owner'] => ({
  noun: 'team',
  attribute: 'team_id',
  type: 'spotlight_team',
  key,
  id: `id-of-${key}`,
});

const editOf = (
  desired: Readonly<Record<string, HclField['expected']>>,
  more: Partial<HclBlockEdit> = {},
  files: Readonly<Record<string, string>> = FILES,
): HclBlockEdit => ({
  file: { path: 'teams/core/lines.tf', content: LINES },
  owner: ownedBy('core'),
  resource: { type: 'spotlight_line', key: 'delivery' },
  block: { type: 'station', key: 'build' },
  fields: fieldsOf(BUILD, desired),
  blocks: [JUDGE],
  module: [],
  files: Object.entries(files).map(([path, content]) => ({ path, content })),
  repository: ['teams/core/lines.tf', ...Object.keys(files)].map((path) => ({
    path,
    isLink: false,
  })),
  made: [],
  read: async (path) => files[path] ?? null,
  ...more,
});

const editedTo = async (edit: HclBlockEdit) => {
  const edited = await editedHclBlock(edit);

  if (!edited.ok) {
    throw new Error(edited.error.message);
  }

  return edited;
};

const errorOf = async (edit: HclBlockEdit) => {
  const edited = await editedHclBlock(edit);

  if (edited.ok) {
    throw new Error('the edit went through');
  }

  return edited.error;
};

const mainOf = async (edit: HclBlockEdit): Promise<string> =>
  (await editedTo(edit)).files.find((each) => each.path === edit.file.path)
    ?.content ?? '';

const fmtClean = (text: string) =>
  !TERRAFORM_INSTALLED || formattedByTerraform(text) === text;

describe('parsedHcl', () => {
  it('reads literals, heredocs, file() calls and references, and leaves other expressions computed', async () => {
    const parsed = await parsedHcl(LINES);
    const delivery = parsed.blocks.find(
      (each) => each.labels[1] === 'core_delivery',
    );
    const blocks = delivery?.body.blocks ?? [];
    if (blocks.length < 3) throw new Error('expected three blocks');
    const [, build, polish] = blocks;
    const readOf = (from: typeof build, name: string) =>
      from.body.attributes.find((each) => each.name === name)?.read;

    expect(readOf(build, 'skills')).toMatchObject({
      kind: 'list',
      items: [
        {
          sourceText: 'spotlight_skill.core_grafana.key',
          read: {
            kind: 'reference',
            type: 'spotlight_skill',
            name: 'core_grafana',
            attribute: 'key',
            suffix: null,
          },
        },
      ],
    });
    expect(readOf(build, 'tools')).toMatchObject({
      kind: 'list',
      items: [
        {
          read: { kind: 'reference', name: 'core_linear', suffix: '.comment' },
        },
        { read: { kind: 'literal', value: 'github.comment' } },
      ],
    });
    expect(readOf(build, 'prompt')).toEqual({
      kind: 'file',
      path: 'prompts/shared.md',
      fromModule: true,
    });
    expect(readOf(polish, 'prompt')).toEqual({
      kind: 'literal',
      value: 'Polish it.\n  Then stop.\n',
    });
    expect(readOf(polish, 'effort')).toEqual({ kind: 'computed' });
  });

  it('unescapes quoted strings and keeps interpolated ones computed', async () => {
    const parsed = await parsedHcl(
      // oxlint-disable-next-line no-template-curly-in-string -- HCL interpolation, written literally
      'a = "x\\"y\\n\\u00e9 $${z}"\nb = "${var.x}-y-${var.z}"\nc = file("p.md")\n',
    );
    if (parsed.attributes.length < 3) {
      throw new Error('expected three attributes');
    }
    const [a, b, c] = parsed.attributes;

    // oxlint-disable-next-line no-template-curly-in-string -- HCL interpolation, written literally
    expect(a.read).toEqual({ kind: 'literal', value: 'x"y\né ${z}' });
    expect(b.read).toEqual({ kind: 'computed' });
    expect(c.read).toEqual({ kind: 'file', path: 'p.md', fromModule: false });
  });

  it('fails on a file that does not parse', async () => {
    await expect(parsedHcl('resource "x" {\n  a = \n')).rejects.toThrow(
      'does not parse as HCL',
    );
  });
});

describe('editedHclBlock', () => {
  it('replaces only the values it changes, keeping every other byte', async () => {
    const main = await mainOf(editOf({ model: 'opus' }));

    expect(main).toBe(
      LINES.replace('    model     = "sonnet"', '    model     = "opus"'),
    );
  });

  it('writes a changed prompt to the station’s own file, leaving a file another station reads alone', async () => {
    const edited = await editedTo(editOf({ prompt: 'Build it, in order.\n' }));

    expect(edited.files).toEqual([
      {
        path: 'teams/core/lines.tf',
        content: LINES.replace(
          // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
          '    prompt    = file("${path.module}/prompts/shared.md")',
          // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
          '    prompt    = file("${path.module}/prompts/core/delivery/build.md")',
        ),
      },
      {
        path: 'teams/core/prompts/core/delivery/build.md',
        content: 'Build it, in order.\n',
      },
    ]);
    expect(fmtClean(edited.files[0]?.content ?? '')).toBe(true);
  });

  it('edits the station’s own prompt file in place, and picks a free name when the usual one is taken', async () => {
    const own = LINES.replace(
      // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
      '    prompt    = file("${path.module}/prompts/shared.md")',
      // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
      '    prompt    = file("${path.module}/prompts/core/delivery/build.md")',
    );
    const files = {
      ...FILES,
      'teams/core/prompts/core/delivery/build.md': 'Build it.\n',
    };

    expect(
      (
        await editedTo(
          editOf(
            { prompt: 'Ship it.\n' },
            { file: { path: 'teams/core/lines.tf', content: own } },
            files,
          ),
        )
      ).files,
    ).toEqual([
      {
        path: 'teams/core/prompts/core/delivery/build.md',
        content: 'Ship it.\n',
      },
    ]);

    const taken = await editedTo(
      editOf(
        { prompt: 'Ship it.\n' },
        {},
        {
          ...FILES,
          'teams/core/prompts/core/delivery/build.md': 'Someone else’s.\n',
        },
      ),
    );

    expect(taken.files.map((each) => each.path)).toEqual([
      'teams/core/lines.tf',
      'teams/core/prompts/core/delivery/build-2.md',
    ]);
  });

  it('says why it changes nothing when one block stands for several lines', async () => {
    const rest =
      ' One block can then create several of them, and an edit would change them all. Edit it manually in the Terraform source.';
    const withLine = (attributes: string): HclBlockEdit['file'] => ({
      path: 'teams/core/lines.tf',
      content: LINES.replace(
        /^resource "spotlight_line" .*$/m,
        `$&\n  ${attributes}`,
      ),
    });

    // At most one line.
    expect(
      await mainOf(
        editOf({ model: 'opus' }, { file: withLine('count = var.on ? 1 : 0') }),
      ),
    ).toContain('"opus"');
    expect(
      await errorOf(
        editOf({ model: 'opus' }, { file: withLine('for_each = var.teams') }),
      ),
    ).toMatchObject({
      code: 'blocks-ambiguous',
      message: `The resource "spotlight_line" with key "delivery" uses \`for_each\`.${rest}`,
    });
    expect(
      await errorOf(
        editOf(
          { model: 'opus' },
          {},
          {
            ...FILES,
            'teams/core/example/main.tf':
              'module "each" {\n  source   = "../"\n  for_each = var.teams\n}\n',
          },
        ),
      ),
    ).toMatchObject({
      code: 'blocks-ambiguous',
      message: `The resource "spotlight_line" with key "delivery" is in a Terraform module, and \`module.each\` calls that module with \`for_each\`.${rest}`,
    });
  });

  it('says why it changes nothing when an override file sets the station again', async () => {
    const path = 'teams/core/lines_override.tf';

    expect(
      await errorOf(
        editOf(
          { model: 'opus' },
          { module: [path] },
          {
            ...FILES,
            [path]:
              'resource "spotlight_line" "core_delivery" {\n  station {\n    key = "build"\n  }\n}\n',
          },
        ),
      ),
    ).toMatchObject({
      code: 'edit-failed',
      message:
        '"teams/core/lines_override.tf" overrides `station` of the resource "spotlight_line" with key "delivery", so an edit of this file may have no effect. Edit it manually in the Terraform source.',
    });
  });

  it('goes by the key or the id of the team, not by the names of the resources', async () => {
    const declaring = (team: string, key: string): HclBlockEdit['file'] => ({
      path: 'teams/core/lines.tf',
      content: `resource "spotlight_team" "core" {\n  key = "${key}"\n}\n${LINES.replaceAll('spotlight_team.core.id', team)}`,
    });

    for (const [team, key] of [
      ['spotlight_team.core.id', 'growth'],
      ['"id-of-growth"', 'core'],
    ] as const) {
      expect(
        await errorOf(
          editOf({ model: 'opus' }, { file: declaring(team, key) }),
        ),
      ).toMatchObject({ code: 'block-not-found' });
    }
    for (const [team, cautions] of [
      ['spotlight_team.core.id', []],
      ['"id-of-core"', []],
      ['var.team_id', ['owner-unknown']],
    ] as const) {
      expect(
        await editedTo(
          editOf({ model: 'opus' }, { file: declaring(team, 'core') }),
        ),
      ).toMatchObject({ cautions });
    }
  });

  describe('beside another reader of the station’s own prompt file', () => {
    const OWN_PROMPT = 'teams/core/prompts/core/delivery/build.md';
    const own = LINES.replace(
      /( {4}prompt {4}= .*)shared\.md/,
      '$1core/delivery/build.md',
    );
    const promptPathBeside = async (
      others: Readonly<Record<string, string>>,
      more: Partial<HclBlockEdit> = {},
    ) => {
      const edited = await editedTo(
        editOf(
          { prompt: 'Ship it.\n' },
          { file: { path: 'teams/core/lines.tf', content: own }, ...more },
          { ...FILES, [OWN_PROMPT]: 'Build it.\n', ...others },
        ),
      );

      return edited.files.find((each) => each.content === 'Ship it.\n')?.path;
    };
    const FRESH = 'teams/core/prompts/core/delivery/build-2.md';

    it('writes a new file when anything in the module or in a module inside may read it', async () => {
      // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
      const reads = '"${path.module}/prompts/core/delivery/build.md"';

      const READERS: readonly Readonly<Record<string, string>>[] = [
        { 'teams/core/a.tf': `locals {\n  a = trimspace(file(${reads}))\n}\n` },
        {
          'teams/core/a.tf': `locals {\n  a = templatefile(${reads}, {})\n}\n`,
        },
        {
          'teams/core/a.tf': 'locals {\n  a = fileset(path.module, "**")\n}\n',
        },
        { 'teams/core/a.tf': 'locals {\n  a = file(var.path)\n}\n' },
        {
          'teams/core/more/a.tf':
            // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
            'locals {\n  a = file("${path.module}/../prompts/core/delivery/build.md")\n}\n',
        },
        { 'teams/core/a.tf': '# See build.md.\n' },
        { 'teams/core/check.sh': 'wc -c prompts/core/delivery/build.md\n' },
        {
          // oxlint-disable-next-line no-template-curly-in-string -- a template that Terraform fills in
          'teams/core/all.md': '${file("prompts/core/delivery/build.md")}\n',
        },
        { 'teams/core/more/broken.tf': 'locals {' },
        { 'teams/core/more/a.tf.json': '{}' },
      ];

      for (const others of READERS) {
        expect(await promptPathBeside(others)).toBe(FRESH);
      }
    });

    it('writes a new file when the repository has Terraform that was not read', async () => {
      const paths = ['teams/core/lines.tf', OWN_PROMPT];

      expect(
        await promptPathBeside(
          {},
          {
            repository: [...paths, 'modules/line/main.tf'].map((path) => ({
              path,
              isLink: false,
            })),
          },
        ),
      ).toBe(FRESH);
    });

    it('goes on in a file it made when only Terraform outside the folder was not read', async () => {
      const pathOf = (made: readonly string[], unread: string) =>
        promptPathBeside(
          {},
          {
            made,
            repository: ['teams/core/lines.tf', OWN_PROMPT, unread].map(
              (path) => ({ path, isLink: false }),
            ),
          },
        );

      expect(await pathOf([OWN_PROMPT], 'modules/line/main.tf')).toBe(
        OWN_PROMPT,
      );
      expect(await pathOf([FRESH], 'modules/line/main.tf')).toBe(FRESH);
      expect(await pathOf([OWN_PROMPT], 'teams/core/more/main.tf')).toBe(FRESH);
    });

    it('warns of Terraform outside the folder that may read a file it made and changes', async () => {
      const cautionsBeside = async (unread: readonly string[]) =>
        (
          await editedTo(
            editOf(
              { prompt: 'Ship it.\n' },
              {
                file: { path: 'teams/core/lines.tf', content: own },
                made: [OWN_PROMPT],
                repository: ['teams/core/lines.tf', OWN_PROMPT, ...unread].map(
                  (path) => ({ path, isLink: false }),
                ),
              },
              { ...FILES, [OWN_PROMPT]: 'Build it.\n' },
            ),
          )
        ).cautions;

      expect(await cautionsBeside(['modules/line/main.tf'])).toContain(
        'made-file-shared',
      );
      expect(await cautionsBeside([])).not.toContain('made-file-shared');
    });

    it('changes nothing when nobody can say which file name is free', async () => {
      const file = { path: 'teams/core/lines.tf', content: LINES };

      expect(
        await errorOf(
          editOf({ prompt: 'Ship it.\n' }, { file, repository: null }),
        ),
      ).toMatchObject({
        code: 'edit-failed',
        attribute: 'prompt',
        message:
          "The new `prompt` needs a new file. The repository has too many files to list, so Spotlight can't tell which file names are free. Edit it manually in the Terraform source.",
      });
      expect(
        await errorOf(
          editOf(
            { prompt: 'Ship it.\n' },
            {
              file,
              repository: [{ path: 'teams/core/prompts', isLink: true }],
            },
          ),
        ),
      ).toMatchObject({
        code: 'edit-failed',
        message:
          'The new `prompt` needs a new file in "teams/core/prompts/core/delivery", but "teams/core/prompts" is a symbolic link. Edit it manually in the Terraform source.',
      });
    });

    it('takes no name of a file that Spotlight does not read, such as a program', async () => {
      const edited = await editedTo(
        editOf(
          { prompt: 'Ship it.\n' },
          { repository: [{ path: OWN_PROMPT, isLink: false }] },
        ),
      );

      expect(edited.files.map((each) => each.path)).toContain(FRESH);
    });

    it('takes no name that differs from another only in capitals', async () => {
      expect(
        await promptPathBeside(
          {
            'teams/core/a.tf':
              // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
              'locals {\n  a = trimspace(file("${path.module}/prompts/core/delivery/build.md"))\n  b = "BUILD-3.md"\n  c = "prompts/core/delivery/Build-4.md"\n}\n',
          },
          {
            repository: [
              { path: 'teams/core/lines.tf', isLink: false },
              { path: OWN_PROMPT, isLink: false },
              { path: OWN_PROMPT.replace('build', 'BUILD-2'), isLink: false },
            ],
          },
        ),
      ).toBe('teams/core/prompts/core/delivery/build-3.md');
      expect(
        await promptPathBeside({
          'teams/core/a.tf':
            // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
            'locals {\n  a = trimspace(file("${path.module}/prompts/core/delivery/build.md"))\n  c = "prompts/core/delivery/BUILD-2.md"\n}\n',
        }),
      ).toBe('teams/core/prompts/core/delivery/build-3.md');
    });

    it('takes no name that another station has for its own file', async () => {
      expect(
        await promptPathBeside(
          {
            'teams/core/a.tf':
              // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
              'locals {\n  a = trimspace(file("${path.module}/prompts/core/delivery/build.md"))\n}\n',
          },
          {
            file: {
              path: 'teams/core/lines.tf',
              content: own.replace(/"polish"/, '"build-2"'),
            },
          },
        ),
      ).toBe('teams/core/prompts/core/delivery/build-3.md');
    });

    it('takes no name that a file reads already, though it is not there', async () => {
      expect(
        await promptPathBeside({
          'teams/core/a.tf':
            // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
            'locals {\n  a = try(file("${path.module}/prompts/core/delivery/build-2.md"), file("build.md"))\n}\n',
        }),
      ).toBe('teams/core/prompts/core/delivery/build-3.md');
    });

    it('edits it in place beside another file of the same name, and texts that name it', async () => {
      expect(
        await promptPathBeside({
          'teams/core/a.tf':
            // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
            'locals {\n  a = file("${path.module}/judges/core/delivery/build.md")\n}\n',
          'teams/core/judges/core/delivery/build.md': 'It builds.\n',
          'teams/core/README.md': 'The prompt is in build.md.\n',
        }),
      ).toBe(OWN_PROMPT);
    });

    it('goes on in the new file it wrote before, and names the file it leaves behind', async () => {
      const others = {
        'teams/core/a.tf': `locals {\n  a = trimspace(file("\${path.module}/prompts/core/delivery/build.md"))\n}\n`,
      };
      const first = await editedTo(
        editOf(
          { prompt: 'Ship it.\n' },
          { file: { path: 'teams/core/lines.tf', content: own } },
          { ...FILES, [OWN_PROMPT]: 'Build it.\n', ...others },
        ),
      );
      const second = await editedTo(
        editOf(
          { prompt: 'Ship it.\n' },
          {
            file: {
              path: 'teams/core/lines.tf',
              content: own.replace('delivery/build.md', 'delivery/build-2.md'),
            },
          },
          { ...FILES, [FRESH]: 'Build it.\n', ...others },
        ),
      );

      expect(first.leftFiles).toEqual([
        { attribute: 'prompt', path: OWN_PROMPT, instead: FRESH },
      ]);
      expect(second).toMatchObject({
        files: [{ path: FRESH, content: 'Ship it.\n' }],
        leftFiles: [],
      });
    });

    it('says that a file outside the folder was not read', async () => {
      expect(
        await errorOf(
          editOf(
            { prompt: 'Ship it.\n' },
            {
              file: {
                path: 'teams/core/lines.tf',
                content: own.replace(
                  /file\("[^"]*delivery\/build\.md"\)/,
                  // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
                  'file("${path.module}/../build.md")',
                ),
              },
            },
          ),
        ),
      ).toMatchObject({
        code: 'file-missing',
        message:
          '`prompt` reads "teams/build.md". Spotlight reads only the files in "teams/core" and its subfolders. Edit it manually in the Terraform source.',
      });
    });

    it('says that a file is there, but cannot be read', async () => {
      for (const [isLink, what] of [
        [false, 'executable'],
        [true, 'a symbolic link'],
      ] as const)
        expect(
          await errorOf(
            editOf(
              { prompt: 'Ship it.\n' },
              {
                file: { path: 'teams/core/lines.tf', content: own },
                repository: [{ path: OWN_PROMPT, isLink }],
              },
            ),
          ),
        ).toMatchObject({
          code: 'file-missing',
          message: `\`prompt\` reads "${OWN_PROMPT}". Spotlight can't read this file because it's ${what}. Make it a regular file, or edit it manually in the Terraform source.`,
        });
    });

    it('edits it in place beside files that cannot read it', async () => {
      expect(
        await promptPathBeside({
          'teams/core/a.tf':
            // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
            'locals {\n  a = file("${path.module}/prompts/core/delivery/plan.md")\n}\n',
          'README.md': 'See the prompts.\n',
          '.terraform.lock.hcl': '# nothing\n',
        }),
      ).toBe(OWN_PROMPT);
    });
  });

  it('goes on with very many comments in a list, or labels in a file beside it', async () => {
    const comments = '#\n'.repeat(130_000);
    const other = 'teams/core/other.tf';
    const edited = await editedTo(
      editOf(
        { skills: ['oncall'] },
        {
          file: {
            path: 'teams/core/lines.tf',
            content: LINES.replace(
              '[spotlight_skill.core_grafana.key]',
              () =>
                `[\n${comments}      spotlight_skill.core_grafana.key,\n    ]`,
            ),
          },
          module: [other],
        },
        { ...FILES, [other]: `locals ${'a '.repeat(130_000)}{}\n` },
      ),
    );

    expect(edited.files[0]?.content).toContain(
      `${comments}      spotlight_skill.core_oncall.key,\n`,
    );
    expect(edited.movedComments).toHaveLength(130_000);
  }, 30_000);

  it('keeps CRLF line endings in the file and in a rewritten prompt', async () => {
    const crlf = LINES.replace(/\n/g, '\r\n');
    const edited = await editedTo(
      editOf(
        { effort: 'high', prompt: 'Build.\nThen ship.\n' },
        { file: { path: 'teams/core/lines.tf', content: crlf } },
        { ...FILES, 'teams/core/prompts/shared.md': 'Build it.\r\n' },
      ),
    );
    if (edited.files.length < 2) throw new Error('expected two files');
    const [main, prompt] = edited.files;

    expect(main.content).toContain(
      '    passes_to = ["completed"]\r\n\r\n    effort = "high"\r\n\r\n    judge {',
    );
    expect(main.content.replace(/\r\n/g, '')).not.toContain('\n');
    expect(prompt.content).toBe('Build.\r\nThen ship.\r\n');
  });

  it('keeps the way a line of a prompt file writes its accents, and joins them in a new line', async () => {
    const edited = await editedTo(
      editOf(
        {},
        {
          fields: fieldsOf(
            { ...BUILD, prompt: 'Caf\u00e9.\nTea.\n' },
            { prompt: 'Caf\u00e9.\nMate\u0301.\n' },
          ),
        },
        { ...FILES, 'teams/core/prompts/shared.md': 'Cafe\u0301.\nTea.\n' },
      ),
    );

    expect(edited.files.map((each) => each.content)).toContain(
      'Cafe\u0301.\nMat\u00e9.\n',
    );
  });

  it('replaces a heredoc prompt in place, and writes a quoted string when something follows the value on its line', async () => {
    const polish = {
      block: { type: 'station', key: 'polish' },
      fields: fieldsOf(
        { prompt: 'Polish it.\n  Then stop.\n' },
        { prompt: 'Polish it.\nStop there.\n' },
        'polish',
      ),
      blocks: [],
    };
    const main = await mainOf(editOf({}, polish));

    expect(main).toContain(
      '    prompt = <<EOT\nPolish it.\nStop there.\nEOT\n    effort',
    );
    expect(fmtClean(main)).toBe(true);

    const commented = await mainOf(editOf({ harness: 'codex\nfirst\n' }));

    expect(commented).toContain(
      '    harness   = "codex\\nfirst\\n" // the harness we trust\n',
    );
  });

  it('adds what the block leaves out after its last attribute', async () => {
    const main = await mainOf(
      editOf({ effort: 'high', description: 'Builds.' }),
    );

    expect(main).toContain(
      '    passes_to = ["completed"]\n\n    effort      = "high"\n    description = "Builds."\n\n    judge {',
    );
    expect(fmtClean(main)).toBe(true);
  });

  it('spreads a block written on one line before adding to it', async () => {
    const oneLine = `resource "spotlight_line" "core_delivery" {\n  key = "delivery"\n  station { key = "build" }\n}\n`;
    const main = await mainOf(
      editOf(
        { model: 'opus' },
        {
          file: { path: 'main.tf', content: oneLine },
          fields: fieldsOf({ model: null }, { model: 'opus' }),
          blocks: [],
        },
      ),
    );

    expect(main).toBe(
      `resource "spotlight_line" "core_delivery" {\n  key = "delivery"\n  station {\n    key = "build"\n\n    model = "opus"\n  }\n}\n`,
    );
    expect(fmtClean(main)).toBe(true);
  });

  it('does not touch a file that Terraform refuses', async () => {
    for (const [content, message] of [
      [
        'locals {\n  a = 1\n  a = 2\n}\n',
        'The file sets `a` more than once in the same block, near character 19.',
      ],
      [
        'locals {\n  a = 1 }\n',
        'The file does not parse as HCL, near character 17.',
      ],
    ]) {
      expect(
        await errorOf(
          editOf({ model: 'opus' }, { file: { path: 'main.tf', content } }),
        ),
      ).toMatchObject({ code: 'unparsable', message });
    }
  });

  it('names the file of a description that is gone', async () => {
    const edited = await editedTo(
      editOf(
        {},
        {
          file: {
            path: 'main.tf',
            content:
              // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
              'resource "spotlight_line" "core_delivery" {\n  key = "delivery"\n  station {\n    key = "build"\n    description = file("${path.module}/about.md")\n  }\n}\n',
          },
          fields: fieldsOf(
            { description: 'It builds.\n' },
            { description: null },
          ),
          blocks: [],
        },
        { 'about.md': 'It builds.\n' },
      ),
    );

    expect(edited.leftFiles).toEqual([
      { attribute: 'description', path: 'about.md', instead: null },
    ]);
  });

  // In steps that grow with the square of the spaces this takes hours.
  it('reads a list with very many spaces in it', async () => {
    const spaces = ' '.repeat(1_000_000);

    expect(
      listWithComments(
        `[\n${spaces}"a",${spaces}# one\n${spaces}"b"${spaces}x\n]`,
        {
          span: { start: 0, end: 4_000_015 },
          items: [
            [1_000_002, 1_000_005],
            [3_000_012, 3_000_015],
          ].map(([start, end]) => ({
            span: { start, end },
            sourceText: '',
            read: { kind: 'computed' },
          })),
          comments: [],
        },
        [],
        '\n',
      ),
    ).toBeNull();
    expect(
      listWithComments(
        `[\n${spaces}"a",\n]`,
        {
          span: { start: 0, end: 1_000_008 },
          items: [
            {
              span: { start: 1_000_002, end: 1_000_005 },
              sourceText: '"a"',
              read: { kind: 'computed' },
            },
          ],
          comments: [],
        },
        [
          { text: '"a"', was: 0 },
          { text: '"b"', was: null },
        ],
        '\n',
      )?.text,
    ).toBe(`[\n${spaces}"a",\n${spaces}"b",\n]`);
  });

  it('keeps every comment, or says why it changes nothing', async () => {
    const withStation = (station: string) => ({
      file: {
        path: 'main.tf',
        content: `resource "spotlight_line" "core_delivery" {\n  key = "delivery"\n  ${station}\n}\n`,
      },
      blocks: [],
    });
    const skills = (from: readonly string[], to: readonly string[]) => ({
      fields: fieldsOf({ skills: from }, { skills: to }),
    });

    expect(
      await mainOf(
        editOf(
          {},
          {
            ...withStation(
              'station {\n    key = "build"\n    skills = [\n      "a", # first\n      "b"  # second\n    ]\n  }',
            ),
            ...skills(['a', 'b'], ['b', 'a', 'c']),
          },
        ),
      ),
    ).toContain(
      'skills = [\n      "b",  # second\n      "a", # first\n      "c",\n    ]',
    );
    expect(
      await errorOf(
        editOf(
          {},
          {
            ...withStation(
              'station {\n    key = "build"\n    skills = ["a", /* second */ "b"]\n  }',
            ),
            ...skills(['a', 'b'], ['a']),
          },
        ),
      ),
    ).toMatchObject({
      code: 'edit-failed',
      attribute: 'skills',
      message:
        '`skills` has a comment that this edit would remove. Edit it manually in the Terraform source.',
    });
    // The comma of the first item is on the line of the second.
    expect(
      await errorOf(
        editOf(
          {},
          {
            ...withStation(
              'station {\n    key = "build"\n    skills = [\n      "a" # first\n      , "b"\n    ]\n  }',
            ),
            ...skills(['a', 'b'], ['a', 'b', 'c']),
          },
        ),
      ),
    ).toMatchObject({ code: 'edit-failed', attribute: 'skills' });

    const inside = withStation(
      'station {\n    key = "build"\n    skills = [\n      ("a" /* first */),\n    ]\n  }',
    );

    expect(
      await mainOf(editOf({}, { ...inside, ...skills(['a'], ['a', 'b']) })),
    ).toContain('      ("a" /* first */),\n      "b",\n');
    expect(
      await errorOf(editOf({}, { ...inside, ...skills(['a'], ['b']) })),
    ).toMatchObject({ code: 'edit-failed', attribute: 'skills' });
    expect(
      await errorOf(
        editOf(
          {},
          {
            ...withStation('station { key = "build" /* why */ }'),
            fields: fieldsOf({ model: null }, { model: 'opus' }),
          },
        ),
      ),
    ).toMatchObject({
      code: 'edit-failed',
      message:
        "The station block is written on one line with a comment, so Spotlight can't add to it. Edit it manually in the Terraform source.",
    });
  });

  it('keeps references, refers to the team’s own skills and integrations, and writes the rest as literals', async () => {
    const main = await mainOf(
      editOf({
        skills: ['grafana', 'oncall', 'catalog.research@1.0.0'],
        tools: ['github.comment', 'linear.create', 'linear.comment'],
      }),
    );

    expect(main).toContain(
      // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
      '    tools     = ["github.comment", "${spotlight_integration.core_linear.integration}.create", "${spotlight_integration.core_linear.integration}.comment"]\n',
    );
    expect(main).toContain(
      '    skills    = [spotlight_skill.core_grafana.key, spotlight_skill.core_oncall.key, "catalog.research@1.0.0"]\n',
    );
    expect(fmtClean(main)).toBe(true);
  });

  it('refers to skills and integrations written in another file of the module', async () => {
    const at = LINES.indexOf('resource "spotlight_line"');
    const files = { ...FILES, 'teams/core/skills.tf': LINES.slice(0, at) };
    const main = await mainOf(
      editOf(
        {
          skills: ['grafana', 'oncall'],
          tools: ['linear.comment'],
        },
        {
          file: { path: 'teams/core/lines.tf', content: LINES.slice(at) },
          module: ['teams/core/skills.tf'],
        },
        files,
      ),
    );

    expect(main).toContain(
      // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
      '    tools     = ["${spotlight_integration.core_linear.integration}.comment"]\n',
    );
    expect(main).toContain(
      '    skills    = [spotlight_skill.core_grafana.key, spotlight_skill.core_oncall.key]\n',
    );
  });

  it('fails on another file of the module that does not parse, naming it', async () => {
    const error = await errorOf(
      editOf(
        { model: 'opus' },
        { module: ['teams/core/skills.tf'] },
        { ...FILES, 'teams/core/skills.tf': 'resource "spotlight_skill" {\n' },
      ),
    );

    expect(error).toMatchObject({ code: 'unparsable' });
    expect(error.message).toContain('"teams/core/skills.tf"');
  });

  it('does not change what it cannot resolve, and lists what it could not check', async () => {
    const elsewhere = LINES.replace(
      'skills    = [spotlight_skill.core_grafana.key]',
      'skills    = [module.shared.skill]',
    );
    const error = await errorOf(
      editOf(
        { skills: ['oncall'] },
        { file: { path: 'teams/core/lines.tf', content: elsewhere } },
      ),
    );

    expect(error).toMatchObject({
      code: 'computed-attribute',
      attribute: 'skills',
      expression: '[module.shared.skill]',
      wanted: ['oncall'],
    });

    const unchecked = await editedTo(
      editOf(
        { model: 'opus' },
        { file: { path: 'teams/core/lines.tf', content: elsewhere } },
      ),
    );

    expect(unchecked.unchecked).toEqual(['skills']);
  });

  it('fails on a plain relative file() it cannot follow, and a computed attribute, saying what it wanted', async () => {
    const plain = LINES.replace(
      // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
      'prompt    = file("${path.module}/prompts/shared.md")',
      'prompt    = file("prompts/shared.md")',
    );

    expect(
      await errorOf(
        editOf(
          { prompt: 'Ship.\n' },
          { file: { path: 'teams/core/lines.tf', content: plain } },
        ),
      ),
    ).toMatchObject({ code: 'computed-attribute', attribute: 'prompt' });
    expect(
      await errorOf(
        editOf(
          {},
          {
            block: { type: 'station', key: 'polish' },
            fields: [
              { name: 'effort', expected: 'high', desired: 'max', unset: null },
            ],
            blocks: [],
          },
        ),
      ),
    ).toEqual({
      code: 'computed-attribute',
      message:
        'Terraform computes `effort` from `var.effort`. Edit it manually in the Terraform source.',
      attribute: 'effort',
      expression: 'var.effort',
      wanted: 'max',
    });
  });

  it('finds the line of the edit’s team when two teams share a line key', async () => {
    const growth = `resource "spotlight_team" "core" {\n  key = "core"\n}\n\nresource "spotlight_team" "growth" {\n  key = "growth"\n}\n\n${LINES.replace(
      'resource "spotlight_line" "review" {',
      'resource "spotlight_line" "growth_delivery" {\n  team_id = spotlight_team.growth.id\n  key     = "delivery"\n  name    = "Delivery"\n}\n\nresource "spotlight_line" "review" {',
    )}`;

    expect(
      await mainOf(
        editOf(
          { model: 'opus' },
          { file: { path: 'teams/core/lines.tf', content: growth } },
        ),
      ),
    ).toContain('model     = "opus"');
    expect(
      await errorOf(
        editOf(
          { model: 'opus' },
          {
            file: { path: 'teams/core/lines.tf', content: growth },
            owner: ownedBy('design'),
          },
        ),
      ),
    ).toMatchObject({ code: 'block-not-found' });

    const lineOf = (name: string, team: string): string =>
      `resource "spotlight_line" "${name}" {\n  team_id = ${team}\n  key = "delivery"\n  station {\n    key = "build"\n    model = "sonnet"\n  }\n}\n`;
    const only = editOf(
      {},
      {
        file: { path: 'main.tf', content: lineOf('a', 'var.t1') },
        fields: fieldsOf({ model: 'sonnet' }, { model: 'opus' }),
        blocks: [],
      },
    );

    expect(await mainOf(only)).toContain('model = "opus"');
    expect(
      await errorOf({
        ...only,
        file: {
          path: 'main.tf',
          content: `${lineOf('a', 'var.t1')}${lineOf('b', 'var.t2')}`,
        },
      }),
    ).toMatchObject({ code: 'blocks-ambiguous' });
  });

  it('fails when no block or more than one block has the key', async () => {
    expect(
      await errorOf(
        editOf({}, { block: { type: 'station', key: 'ship' }, fields: [] }),
      ),
    ).toMatchObject({
      code: 'block-not-found',
      message:
        'The resource has no station block with key "ship". Found: 3 station blocks in the resource with key "delivery", 0 with key "ship"',
    });

    const twice = LINES.replace(
      '  station {\n    key    = "polish"',
      '  station {\n    key = "build"\n  }\n\n  station {\n    key    = "polish"',
    );

    expect(
      await errorOf(
        editOf({}, { file: { path: 'teams/core/lines.tf', content: twice } }),
      ),
    ).toMatchObject({ code: 'blocks-ambiguous' });
  });

  it('writes the change onto a file that drifted in what it leaves alone, and says what drifted', async () => {
    const driftedIn = (from: string, to: string) =>
      editedTo(
        editOf(
          { model: 'opus' },
          {
            file: {
              path: 'teams/core/lines.tf',
              content: LINES.replace(from, to),
            },
          },
        ),
      );

    for (const [from, to, name, found] of [
      ['harness   = "claude-code"', 'harness   = "codex"', 'harness', 'codex'],
      [
        'check     = "npm test"',
        'check     = "npm run test"',
        'check',
        'npm run test',
      ],
      ['passes_to = ["completed"]', 'passes_to = []', 'passes_to', []],
      [
        'pass_threshold = 0.6',
        'pass_threshold = 0.7',
        'judge.pass_threshold',
        0.7,
      ],
      [
        'skills    = [spotlight_skill.core_grafana.key]',
        'skills    = []',
        'skills',
        [],
      ],
    ] as const) {
      const edited = await driftedIn(from, to);

      expect(
        edited.files.find((each) => each.path === 'teams/core/lines.tf')
          ?.content,
      ).toContain('model     = "opus"');
      expect(edited.drifted).toEqual([
        {
          name,
          values: {
            expected: name === 'judge.pass_threshold' ? 0.6 : BUILD[name],
            found,
          },
        },
      ]);
    }

    expect(
      (
        await editedTo(
          editOf(
            { model: 'opus' },
            {},
            { ...FILES, 'teams/core/judges/good.md': 'Runs ship.\n' },
          ),
        )
      ).drifted,
    ).toEqual([
      {
        name: 'judge.rubric',
        values: { expected: 'Good runs ship.\n', found: 'Runs ship.\n' },
      },
    ]);
    expect(
      (
        await editedTo(
          editOf(
            { model: 'opus' },
            { blocks: [{ type: 'judge', expected: null }] },
          ),
        )
      ).drifted,
    ).toEqual([{ name: 'judge', values: null }]);
    expect((await editedTo(editOf({ model: 'opus' }))).drifted).toEqual([]);
  });

  it('fails when the file changed a value the edit changes too', async () => {
    expect(
      await errorOf(
        editOf(
          { model: 'opus' },
          {
            file: {
              path: 'teams/core/lines.tf',
              content: LINES.replace(
                'model     = "sonnet"',
                'model     = "haiku"',
              ),
            },
          },
        ),
      ),
    ).toMatchObject({
      code: 'base-changed',
      attribute: 'model',
      message:
        '`model` changed in the repository, and the edit changes it too. The file no longer has the value that the edit starts from.',
    });
    expect(
      await errorOf(
        editOf(
          {},
          {
            blocks: [
              {
                ...JUDGE,
                desired: { pass_threshold: 0.8 },
              },
            ],
            file: {
              path: 'teams/core/lines.tf',
              content: LINES.replace(
                'pass_threshold = 0.6',
                'pass_threshold = 0.7',
              ),
            },
          },
        ),
      ),
    ).toMatchObject({
      code: 'base-changed',
      attribute: 'judge.pass_threshold',
    });
  });

  it('checks a prompt file before taking the prompt away', async () => {
    expect(
      await errorOf(
        editOf(
          { prompt: null },
          {},
          {
            ...FILES,
            'teams/core/prompts/shared.md': 'Something else.\n',
          },
        ),
      ),
    ).toMatchObject({ code: 'base-changed', attribute: 'prompt' });
    expect(await mainOf(editOf({ prompt: null }))).toContain(
      '    prompt    = null\n',
    );
  });

  it('writes any other attribute read with file() to the station’s own file too, and never inlines one it has no file for', async () => {
    const described = LINES.replace(
      '    check     = "npm test"\n',
      // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
      '    check     = "npm test"\n    description = file("${path.module}/prompts/shared.md")\n',
    );
    const fields = (fresh: boolean): readonly HclField[] => [
      ...fieldsOf(BUILD),
      {
        name: 'description',
        expected: 'Build it.\n',
        desired: 'Builds the change.\n',
        unset: null,
        ...(fresh
          ? { freshFile: 'prompts/core/delivery/build.description.md' }
          : {}),
      },
    ];
    const edit = (fresh: boolean) =>
      editOf(
        {},
        {
          file: { path: 'teams/core/lines.tf', content: described },
          fields: fields(fresh),
        },
      );
    const edited = await editedTo(edit(true));

    expect(edited.files.map((each) => each.path)).toEqual([
      'teams/core/lines.tf',
      'teams/core/prompts/core/delivery/build.description.md',
    ]);
    expect(edited.files[0]?.content).toContain(
      // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
      'description = file("${path.module}/prompts/core/delivery/build.description.md")',
    );
    expect(edited.files[0]?.content).toContain(
      // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
      '    prompt    = file("${path.module}/prompts/shared.md")',
    );
    expect(await errorOf(edit(false))).toMatchObject({
      code: 'edit-failed',
      attribute: 'description',
    });
  });

  it('fails on a prompt file the repository does not contain', async () => {
    expect(await errorOf(editOf({ prompt: 'Ship.\n' }, {}, {}))).toMatchObject({
      code: 'file-missing',
    });
  });
});
