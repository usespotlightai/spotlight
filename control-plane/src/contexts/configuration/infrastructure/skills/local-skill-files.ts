import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import type { LocalSkillsPort } from '@configuration/application/ports/local-skills.port';
import type { SkillFile } from '@configuration/application/ports/skill-folders.port';
import { filesIn } from '@configuration/infrastructure/skills/files-in';

const LOCAL_SKILLS_DIRECTORY = join(__dirname, 'local');

const ADDRESS = /\{\{SPOTLIGHT_URL\}\}/g;

export class LocalSkillFiles implements LocalSkillsPort {
  private readonly byName: ReadonlyMap<string, readonly SkillFile[]>;

  constructor(
    private readonly spotlightUrl: string,
    directory: string = LOCAL_SKILLS_DIRECTORY,
  ) {
    this.byName = new Map(
      readdirSync(directory, { withFileTypes: true })
        .filter((each) => each.isDirectory())
        .map((each) => [each.name, filesIn(join(directory, each.name))]),
    );
  }

  named(name: string): readonly SkillFile[] | null {
    const files = this.byName.get(name);

    return files
      ? files.map((each) => ({
          path: each.path,
          text: each.text.replace(ADDRESS, () => this.spotlightUrl),
        }))
      : null;
  }
}
