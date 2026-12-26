import { LocalSkillFiles } from '@configuration/infrastructure/skills/local-skill-files';
import { describe, expect, it } from 'vitest';

const skills = new LocalSkillFiles('https://spotlight.example.com');

describe('LocalSkillFiles', () => {
  it('gives the setup skill with this Spotlight’s address in it', () => {
    const files = skills.named('setup');
    const main = files?.find((each) => each.path === 'SKILL.md');

    expect(main?.text).toContain('name: spotlight-setup');
    expect(main?.text).toContain(
      'export SPOTLIGHT_URL=https://spotlight.example.com',
    );
    expect(main?.text).not.toContain('{{SPOTLIGHT_URL}}');
    expect(files?.map((each) => each.path).sort()).toEqual([
      'SKILL.md',
      'runner-image.yml',
      'workflow.yml',
    ]);
  });

  it('has no skill under another name', () => {
    expect(skills.named('handover')).toBeNull();
  });
});
