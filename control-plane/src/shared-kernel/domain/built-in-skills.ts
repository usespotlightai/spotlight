import { SkillKey } from '@shared-kernel/domain/value-objects/skill-key.vo';

export const HANDING_OVER = SkillKey.of('spotlight-handover');

export const OPENING_PULL_REQUESTS = SkillKey.of('spotlight-pull-request');

export const REVIEWING_PULL_REQUESTS = SkillKey.of('spotlight-review');

export const PROPOSING_TASKS = SkillKey.of('spotlight-propose');

export const USING_TOOLS = SkillKey.of('spotlight-tools');

export const BUILT_IN_SKILL_KEY_LIST: readonly SkillKey[] = [
  HANDING_OVER,
  OPENING_PULL_REQUESTS,
  REVIEWING_PULL_REQUESTS,
  PROPOSING_TASKS,
  USING_TOOLS,
];
