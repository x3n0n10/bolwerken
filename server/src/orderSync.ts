const HOUR = 3_600_000;

export class OrderSync {
  #run: (now: Date) => Promise<void>;
  #running: Promise<void> | null = null;
  #timer: NodeJS.Timeout | null = null;
  constructor(run: (now: Date) => Promise<void>) { this.#run = run; }

  sync(now = new Date()): Promise<void> {
    this.#running ??= this.#run(now).finally(() => { this.#running = null; });
    return this.#running;
  }

  start(): void {
    this.stop();
    const run = () => this.sync().catch((e) => console.error(`order sync: ${e instanceof Error ? e.message : e}`));
    void run();
    this.#timer = setInterval(run, HOUR).unref();
  }

  stop(): void { if (this.#timer) clearInterval(this.#timer); this.#timer = null; }
}
