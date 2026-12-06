import type { SkillFile } from '@configuration/application/ports/skill-folders.port';

export const LOCAL_SKILLS = Symbol('LOCAL_SKILLS');

export interface LocalSkillsPort {
  named(name: string): readonly SkillFile[] | null;
}
