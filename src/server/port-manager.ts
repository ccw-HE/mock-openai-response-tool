import type { FastifyInstance } from "fastify";

export class PortManager {
  readonly #servers = new Map<number, FastifyInstance>();

  constructor(
    private readonly options: {
      webPort: number;
      portRangeMin: number;
      portRangeMax: number;
      defaultStartPort: number;
      createServer: (port: number) => Promise<FastifyInstance>;
    }
  ) {}

  async start(port: number): Promise<void> {
    if (this.#servers.has(port)) return;
    if (port === this.options.webPort) {
      throw new Error(`端口 ${port} 是控制台端口，不可用作模拟端口`);
    }
    if (port < this.options.portRangeMin || port > this.options.portRangeMax) {
      throw new Error(
        `端口 ${port} 不在允许范围 ${this.options.portRangeMin}-${this.options.portRangeMax} 内`
      );
    }

    const app = await this.options.createServer(port);
    this.#servers.set(port, app);
  }

  async stop(port: number): Promise<void> {
    const app = this.#servers.get(port);
    if (!app) return;
    try {
      await app.close();
    } finally {
      this.#servers.delete(port);
    }
  }

  async stopAll(): Promise<void> {
    await Promise.all(Array.from(this.#servers.keys(), (port) => this.stop(port)));
  }

  findNextAvailablePort(
    configuredPorts: Iterable<number>,
    additionalUsedPorts: ReadonlySet<number> = new Set()
  ): number {
    const usedPorts = new Set(this.#servers.keys());
    usedPorts.add(this.options.webPort);
    for (const port of configuredPorts) usedPorts.add(port);
    additionalUsedPorts.forEach((port) => usedPorts.add(port));

    let candidate = this.options.defaultStartPort;
    while (usedPorts.has(candidate) && candidate <= this.options.portRangeMax) {
      candidate++;
    }
    if (candidate > this.options.portRangeMax) {
      candidate = this.options.portRangeMin;
      while (usedPorts.has(candidate) && candidate <= this.options.portRangeMax) {
        candidate++;
      }
    }
    if (candidate > this.options.portRangeMax) {
      throw new Error("没有可用端口");
    }
    return candidate;
  }
}
