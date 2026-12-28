// Servers that work on the same thing, the innermost last: one looks while another waits at some point of its work.
const NEVER = new Promise<never>(() => {});

export class Servers {
  private readonly dying: (() => void)[] = [];

  get working(): boolean {
    return this.dying.length > 0;
  }

  // Another server does this work, to its end or until it dies.
  async work(work: () => Promise<void>): Promise<void> {
    const died = new Promise<void>((resolve) => {
      this.dying.push(resolve);
    });

    try {
      await Promise.race([work(), died]);
    } finally {
      this.dying.pop();
    }
  }

  // The innermost server is lost: its work never goes on.
  dies(): Promise<never> {
    this.dying[this.dying.length - 1]?.();

    return NEVER;
  }
}
