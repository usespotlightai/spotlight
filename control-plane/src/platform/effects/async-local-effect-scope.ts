import { AsyncLocalStorage } from 'node:async_hooks';

import { Injectable } from '@nestjs/common';
import type { EffectScopePort } from '@shared-kernel/application/ports/effect-scope.port';

@Injectable()
export class AsyncLocalEffectScope implements EffectScopePort {
  private readonly asyncLocal = new AsyncLocalStorage<string>();

  current(): string | null {
    return this.asyncLocal.getStore() ?? null;
  }

  within<T>(scope: string, work: () => Promise<T>): Promise<T> {
    return this.asyncLocal.run(scope, work);
  }
}
