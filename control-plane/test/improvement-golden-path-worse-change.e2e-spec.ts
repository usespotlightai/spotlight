import { describe } from 'vitest';

import {
  improvementLoop,
  openImprovementLoop,
  WORSE_CHANGE,
} from './support/improvement-loop';

openImprovementLoop();

describe('improvement-golden-path', () => {
  improvementLoop(WORSE_CHANGE);
});
