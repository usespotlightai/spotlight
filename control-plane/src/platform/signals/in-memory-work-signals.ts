import type {
  WorkSignalsPort,
  WorkTopic,
} from '@shared-kernel/application/ports/work-signals.port';

type Watcher = () => void;

export class InMemoryWorkSignals implements WorkSignalsPort {
  readonly #watchers = new Map<WorkTopic, Set<Watcher>>();

  signal(topics: readonly WorkTopic[]): void {
    const woken = new Set<Watcher>();

    for (const topic of topics) {
      for (const watcher of this.#watchers.get(topic) ?? []) {
        woken.add(watcher);
      }
    }

    for (const watcher of woken) {
      watcher();
    }
  }

  signalEveryone(): void {
    const everyone = new Set(
      [...this.#watchers.values()].flatMap((watchers) => [...watchers]),
    );

    for (const watcher of everyone) {
      watcher();
    }
  }

  watch(topics: readonly WorkTopic[], signalled: () => void): () => void {
    const distinct = [...new Set(topics)];
    const watcher: Watcher = () => signalled();

    for (const topic of distinct) {
      const watchers = this.#watchers.get(topic) ?? new Set();
      watchers.add(watcher);
      this.#watchers.set(topic, watchers);
    }

    return () => {
      for (const topic of distinct) {
        const watchers = this.#watchers.get(topic);
        watchers?.delete(watcher);

        if (watchers?.size === 0) {
          this.#watchers.delete(topic);
        }
      }
    };
  }
}
