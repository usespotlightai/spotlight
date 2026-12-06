import type { PatternLinking } from '@maintenance/application/services/pattern-linking.service';
import { partial } from '@shared-kernel/domain/partial.fake-spec';

// Links nothing: for filing tests that leave linking out.
export const noLinking = partial<PatternLinking>({ linked: async () => {} });
