import { itemAt } from '@shared-kernel/domain/item-at';

const INSTRUCTION_FILES: ReadonlySet<string> = new Set([
  'AGENTS.md',
  'CLAUDE.md',
  'CLAUDE.local.md',
  'GEMINI.md',
  '.cursorrules',
  '.windsurfrules',
  'copilot-instructions.md',
]);

const GUIDANCE_FOLDERS: ReadonlySet<string> = new Set([
  '.spotlight',
  '.claude',
  '.cursor',
  '.agents',
  '.codex',
]);

const INSTRUCTIONS_FOLDER = /(?:^|\/)\.github\/instructions(?:\/|$)/;

export const isGuidance = (target: string): boolean => {
  const parts = target.split('/');

  return (
    INSTRUCTION_FILES.has(itemAt(parts, parts.length - 1) ?? '') ||
    parts.some((each) => GUIDANCE_FOLDERS.has(each)) ||
    INSTRUCTIONS_FOLDER.test(target)
  );
};
