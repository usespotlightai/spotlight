import type { BriefLessons } from '@maintenance/application/services/brief-lessons.service';
import { partial } from '@shared-kernel/domain/partial.fake-spec';

export const noLessons = partial<BriefLessons>({
  forPattern: async () => [],
  forSearch: async () => [],
});
