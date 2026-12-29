// A time as people on a team say it, with its zone.
export const Moment = {
  in(zone: string, at: Date): string {
    const said = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      dateStyle: 'full',
      timeStyle: 'short',
    }).format(at);

    return `${said} (${zone})`;
  },
};
