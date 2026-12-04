import { Inject, Injectable } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';

// How @nestjs/schedule marks its @Cron (1) and @Interval (3) methods; it does not export them.
const SCHEDULER_TYPE = 'SCHEDULER_TYPE';
const SWEEPING = new Set([1, 3]);

interface Sweep {
  readonly name: string;
  run(): Promise<void>;
}

// Dev only: runs every @Interval and @Cron job at once, so a move of the dev clock takes effect without waiting for their timers.
@Injectable()
export class DevSweeps {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
    @Inject(LOGGER) private readonly logger: LoggerPort,
  ) {}

  async runAll(): Promise<{ swept: string[]; failed: string[] }> {
    const ran: string[] = [];
    const failed: string[] = [];

    for (const sweep of this.sweeps()) {
      try {
        await sweep.run();
        ran.push(sweep.name);
      } catch (error) {
        failed.push(sweep.name);
        this.logger.error(
          { err: error, sweep: sweep.name },
          'Dev sweep failed',
        );
      }
    }

    return { swept: ran, failed };
  }

  private sweeps(): Sweep[] {
    return this.discovery.getProviders().flatMap((wrapper) => {
      const instance: unknown = wrapper.instance;

      if (
        wrapper.isAlias ||
        typeof instance !== 'object' ||
        instance === null ||
        !wrapper.isDependencyTreeStatic()
      ) {
        return [];
      }

      return this.scanner
        .getAllMethodNames(Reflect.getPrototypeOf(instance))
        .flatMap((key): Sweep[] => {
          const method: unknown = Reflect.get(instance, key);

          if (
            typeof method !== 'function' ||
            !SWEEPING.has(
              this.reflector.get<number | undefined>(SCHEDULER_TYPE, method) ??
                0,
            )
          ) {
            return [];
          }

          return [
            {
              name: `${instance.constructor.name}.${key}`,
              run: async () => {
                const ticked: unknown = Reflect.apply(method, instance, []);
                await ticked;
              },
            },
          ];
        });
    });
  }
}
