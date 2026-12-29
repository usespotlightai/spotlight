const MONTH = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'long',
});

// Month: as in 2027-01. Its next one starts on the first, in UTC.
const nextStartOf = (month: string): string => {
  const [year = 0, at = 0] = month.split('-').map(Number);

  return MONTH.format(new Date(Date.UTC(year, at, 1)));
};

interface Ceiling {
  readonly name: string;
  readonly month: string;
  readonly managedBy: 'app' | 'terraform';
}

interface Words {
  readonly headline: string;
  readonly points: readonly string[];
}

const raising = ({ managedBy }: Ceiling): string =>
  managedBy === 'terraform'
    ? 'Its ceiling is set in Terraform.'
    : 'A workspace admin can raise the ceiling.';

export const AgentNotices = {
  asks(name: string, whom: 'person' | 'team'): string {
    return whom === 'person' ? `${name} asks you` : `${name} asks the team`;
  },

  approve(tool: string): string {
    return `Approve or dismiss \`${tool}\`.`;
  },

  approveGoal(title: string): string {
    return `Approve or dismiss the goal “${title}”.`;
  },

  changeGoal(title: string): string {
    return `Decide on the changes to “${title}”.`;
  },

  openGoal: 'Open goal',

  reply: 'Reply',

  openChat: 'Open chat',

  nearCeiling(near: Ceiling): Words {
    return {
      headline: `${near.name} keeps the rest of its monthly ceiling for questions`,
      points: [
        `Its routines and follow-ups rest until ${nextStartOf(near.month)}. It still answers people and questions from tasks. ${raising(near)}`,
      ],
    };
  },

  atCeiling(reached: Ceiling): Words {
    return {
      headline: `${reached.name} reached its monthly ceiling`,
      points: [
        `It still answers people, and starts work again on ${nextStartOf(reached.month)}. ${raising(reached)}`,
      ],
    };
  },

  openSettings: 'Open settings',

  nameAgent: {
    headline: 'Name your team’s agent',
    points: [
      'It works with everyone on your team. The chats you have now stay private.',
    ],
    label: 'Name agent',
  },
};
