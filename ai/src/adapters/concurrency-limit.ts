/** No turn came in time for the work to be worth starting. The HTTP layer answers 503. */
export class BusyError extends Error {
  constructor() {
    super('too many requests at once');
    this.name = 'BusyError';
  }
}

/**
 * Lets only so many pieces of work run at once; the rest wait their turn.
 *
 * One analysis holds up to three photos in memory and one open call to the model.
 * Without a ceiling, a burst of reports makes the service use memory in proportion
 * to the burst. With it, the extra requests wait, in the order they came. One that
 * is still waiting when it is too late to finish in time is refused, which the
 * caller hears at once instead of after work that would be paid for and thrown away.
 */
export class ConcurrencyLimit {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly max: number) {}

  /**
   * Runs `work` when a slot is free. Work still waiting at `latestStart` (epoch
   * milliseconds) is refused with a BusyError and never starts.
   */
  async run<T>(latestStart: number, work: () => Promise<T>): Promise<T> {
    await this.acquire(latestStart);
    try {
      return await work();
    } finally {
      this.release();
    }
  }

  private acquire(latestStart: number): Promise<void> {
    if (this.running < this.max) {
      this.running += 1;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const start = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(
        () => {
          this.waiting.splice(this.waiting.indexOf(start), 1);
          reject(new BusyError());
        },
        Math.max(0, latestStart - Date.now()),
      );
      this.waiting.push(start);
    });
  }

  private release(): void {
    // The slot goes straight to whoever waited longest, so the count does not change.
    const next = this.waiting.shift();
    if (next) next();
    else this.running -= 1;
  }
}
