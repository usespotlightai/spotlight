import { describe } from 'vitest';

import {
  COST_REGRESSION,
  improvementLoop,
  openImprovementLoop,
} from './support/improvement-loop';

openImprovementLoop();

describe('improvement-golden-path', () => {
  improvementLoop(COST_REGRESSION);
});
