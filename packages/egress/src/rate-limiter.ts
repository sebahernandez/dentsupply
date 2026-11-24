export interface HostRateLimiterOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Spaces consecutive requests to the same host by at least `minIntervalMs`.
 * Callers for one host are chained on a per-host promise so concurrent callers
 * are serialized and each observes the previous one's dispatch time.
 */
export class HostRateLimiter {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly tails = new Map<string, Promise<void>>();
  private readonly lastDispatch = new Map<string, number>();

  constructor(options: HostRateLimiterOptions = {}) {
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? realSleep;
  }

  /** Resolves when the caller may dispatch a request to `host`. */
  wait(host: string, minIntervalMs: number): Promise<void> {
    const previous = this.tails.get(host) ?? Promise.resolve();
    const turn = previous.then(async () => {
      const last = this.lastDispatch.get(host);
      if (last !== undefined) {
        const remaining = minIntervalMs - (this.now() - last);
        if (remaining > 0) await this.sleep(remaining);
      }
      this.lastDispatch.set(host, this.now());
    });
    this.tails.set(
      host,
      turn.catch(() => undefined),
    );
    return turn;
  }
}
