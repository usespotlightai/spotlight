const SPOTLIGHT_ADDRESS = 'https://app.usespotlight.tech';

export const atAddress = (command: string, origin: string): string =>
  origin === SPOTLIGHT_ADDRESS ? command : `${command} --url ${origin}`;
