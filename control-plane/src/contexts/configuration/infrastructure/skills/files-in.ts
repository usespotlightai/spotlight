import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SkillFile } from '@configuration/application/ports/skill-folders.port';

export const filesIn = (root: string, within = ''): SkillFile[] =>
  readdirSync(join(root, within), { withFileTypes: true }).flatMap((each) => {
    const path = within ? `${within}/${each.name}` : each.name;

    return each.isDirectory()
      ? filesIn(root, path)
      : [{ path, text: readFileSync(join(root, path), 'utf8') }];
  });
