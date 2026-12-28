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

export const AgentNotices = {
  asks(name: string): string {
    return `${name} asks you`;
  },

  approve(tool: string): string {
    return `Approve or dismiss \`${tool}\`.`;
  },

  reply: 'Reply',

  openChat: 'Open chat',

  atCeiling(reached: {
    readonly name: string;
    readonly month: string;
    readonly managedBy: 'app' | 'terraform';
  }): { readonly headline: string; readonly points: readonly string[] } {
    const change =
      reached.managedBy === 'terraform'
        ? 'Its ceiling is set in Terraform.'
        : 'A workspace admin can raise the ceiling.';

    return {
      headline: `${reached.name} reached its monthly ceiling`,
      points: [
        `It still answers people, and starts work again on ${nextStartOf(reached.month)}. ${change}`,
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
