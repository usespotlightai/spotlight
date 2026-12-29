const SPOTLIGHT_ADDRESS = 'https://app.usespotlight.tech';

export const atAddress = (command: string, origin: string): string =>
  origin === SPOTLIGHT_ADDRESS ? command : `${command} --url ${origin}`;

export const LOGIN_COMMAND = 'spotlight login';

export const SSH_SETUP_COMMAND = 'spotlight ssh setup';
