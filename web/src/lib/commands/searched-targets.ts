import { MousePointer2, Play, Repeat, Spool } from 'lucide-react';

import type {
  ChatSummaryResponseDto,
  MemoryResponseDto,
  PatternMatchResponseDto,
  TeamRunResponseDto,
} from '@/lib/api';
import { chatPath } from '@/lib/chat';
import type { CommandTarget } from '@/lib/commands/targets';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { patternPath } from '@/lib/maintenance';
import { memoryPath } from '@/lib/memory';
import { runPath } from '@/lib/run';
import type { Team } from '@/lib/team';

// What the server found for a search, as palette targets. Each keeps the text the
// server matched as its keywords, so the palette's own filter keeps it too.

export const chatTargets = (
  slug: string,
  team: Team,
  chats: readonly Pick<ChatSummaryResponseDto, 'id' | 'title'>[],
): CommandTarget[] =>
  chats.map((chat) => ({
    id: `chat:${chat.id}`,
    label: chat.title,
    context: team.name,
    icon: MousePointer2,
    to: chatPath(slug, team.id, chat.id),
  }));

const firstLineOf = (text: string): string => text.split('\n')[0]?.trim() ?? '';

export const memoryTargets = (
  slug: string,
  team: Team,
  memories: readonly Pick<MemoryResponseDto, 'key' | 'body'>[],
): CommandTarget[] =>
  memories.map((memory) => ({
    id: `memory:${memory.key}`,
    label: firstLineOf(memory.body),
    context: team.name,
    keywords: [memory.key, memory.body],
    icon: Spool,
    to: memoryPath(slug, team.id, memory.key),
  }));

export const patternTargets = (
  slug: string,
  team: Team,
  patterns: readonly Pick<PatternMatchResponseDto, 'id' | 'summary'>[],
): CommandTarget[] =>
  patterns.map((pattern) => ({
    id: `pattern:${pattern.id}`,
    label: pattern.summary,
    context: team.name,
    icon: Repeat,
    to: patternPath(slug, team.id, pattern.id),
  }));

type FoundRun = Pick<TeamRunResponseDto, 'id' | 'taskTitle' | 'startedAt'> & {
  readonly station: { readonly name: string } | null;
};

const ranOn = (run: FoundRun): string =>
  [
    run.station?.name,
    formatDate(new Date(run.startedAt), { month: 'short', day: 'numeric' }),
  ]
    .filter(Boolean)
    .join(', ');

export const runTargets = (
  slug: string,
  team: Team,
  runs: readonly FoundRun[],
): CommandTarget[] =>
  runs.map((run) => ({
    id: `run:${run.id}`,
    label: run.taskTitle ?? t('shell.searchedTargets.unnamedRun'),
    context: ranOn(run),
    keywords: [run.id, team.name],
    icon: Play,
    to: runPath(slug, team.id, run.id),
  }));
