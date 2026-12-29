import type { TeamAgent } from '@/lib/team-agent';

export const JUNO: TeamAgent = {
  id: 'juno',
  name: 'Juno',
  role: 'Keeps CI green',
  look: { shape: 'flower', color: '#F19D3A' },
  mood: 'working',
  doing: 'Reading last night’s failed builds',
};

const MILO: TeamAgent = {
  id: 'milo',
  name: 'Milo',
  role: 'Looks after dependencies',
  look: { shape: 'diamond', color: '#E94045' },
  mood: 'waiting',
  doing: null,
};

const PIP: TeamAgent = {
  id: 'pip',
  name: 'Pip',
  role: 'Writes the release notes',
  look: { shape: 'star', color: '#3C82F5' },
  mood: 'asleep',
  doing: null,
};

export const TEAM_AGENTS = [JUNO, MILO, PIP];
