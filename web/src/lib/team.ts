import { ChartNoAxesColumn, MousePointer2, Play, Spool } from 'lucide-react';

import { t } from '@/lib/i18n';
import type { TeamAgent } from '@/lib/team-agent';

export type Team = {
  readonly id: string;
  readonly name: string;
  readonly avatarUrl?: string | null;
  // A team that has named agents shows them in the sidebar's own section, not the plain agent.
  readonly agents?: readonly TeamAgent[];
};

export const TEAM_SECTIONS = {
  agent: { label: t('common.team.agent'), icon: MousePointer2 },
  runs: { label: t('common.team.runs'), icon: Play },
  insights: { label: t('common.team.insights'), icon: ChartNoAxesColumn },
  memory: { label: t('common.team.memory'), icon: Spool },
} as const;

export type TeamSectionId = keyof typeof TEAM_SECTIONS;

export const FALLBACK_TEAM_SECTION_ID: TeamSectionId = 'runs';

export const teamPath = (slug: string, teamId: string): string =>
  `/w/${slug}/team/${teamId}`;

export const teamSectionPath = (
  slug: string,
  teamId: string,
  section: TeamSectionId,
): string => `${teamPath(slug, teamId)}/${section}`;

export const linePath = (
  slug: string,
  teamId: string,
  lineId: string,
): string => `${teamPath(slug, teamId)}/lines/${lineId}`;
