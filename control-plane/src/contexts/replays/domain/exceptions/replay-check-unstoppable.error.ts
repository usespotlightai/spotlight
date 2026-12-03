import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

const WHY = {
  ended: 'has already ended',
  'not-its-own':
    'runs only on replays of a search, so stopping that search stops it',
  judging: 'has no runs left to stop; its replays are only being judged',
  'shared-baseline':
    'waits only for a baseline it shares with other checks or a search',
} as const;

export type UnstoppableBecause = keyof typeof WHY;

export class ReplayCheckUnstoppableError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(checkId: string, because: UnstoppableBecause) {
    super(`Replay check ${checkId} ${WHY[because]}.`);
    this.name = 'ReplayCheckUnstoppableError';
  }
}
