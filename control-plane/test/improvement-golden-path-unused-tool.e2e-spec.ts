import { describe } from 'vitest';

import {
  improvementLoop,
  openImprovementLoop,
  UNUSED_TOOL,
} from './support/improvement-loop';

openImprovementLoop();

describe('improvement-golden-path', () => {
  improvementLoop(UNUSED_TOOL);
});
