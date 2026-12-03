import type {
  LessonComponent,
  LessonVerdict,
} from '@maintenance/domain/value-objects/lesson-evidence';
import type { LessonChange } from '@maintenance/domain/value-objects/search-outcome';
import { cut } from '@shared-kernel/domain/cut';

const MAX_CUE = 300;

const MAX_HYPOTHESIS = 240;

const LEADS: Readonly<Record<LessonVerdict, string>> = {
  helped: 'Helped',
  hurt: 'Made it worse',
  'no-effect': 'Made no difference',
  inconclusive: 'Not shown either way',
  confounded: 'Unclear',
};

const CHANGED: Readonly<Record<LessonComponent, string>> = {
  hook: 'a hook',
  script: 'a setup script',
  skill: 'the skills',
  prompt: 'the prompt',
  memory: 'the memories',
  tools: 'the tools',
  model: 'the model',
  decisions: 'the decisions',
};

const NOT_REPLAY_PROVABLE =
  'Replay does not reproduce it, so a replay search cannot prove a fix; it needs a canary on live tasks or a task for the team.';

const firstSentenceOf = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  const end = flat.search(/[.!?](\s|$)/);

  return cut(end === -1 ? flat : flat.slice(0, end + 1), MAX_HYPOTHESIS);
};

export const cueOf = (shows: string): string =>
  cut(`When runs show: ${shows.replace(/\s+/g, ' ').trim()}`, MAX_CUE);

/** What to do or avoid, in one sentence, from the change's hypothesis and what came of it. */
export const lessonTextOf = (
  change: LessonChange | null,
  component: LessonComponent | null,
  verdict: LessonVerdict,
): string =>
  change === null
    ? NOT_REPLAY_PROVABLE
    : `${LEADS[verdict]}: a change to ${component === null ? 'the station config' : CHANGED[component]} (${firstSentenceOf(change.hypothesis)})`;
