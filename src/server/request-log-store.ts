import type { RequestLogEntry } from "../shared/contracts.js";

export class RequestLogStore {
  readonly #entries: RequestLogEntry[] = [];
  readonly #startedAt = new Map<string, bigint>();

  start(requestId: string, startedAt = process.hrtime.bigint()): void {
    this.#startedAt.set(requestId, startedAt);
  }

  finish(
    requestId: string,
    finishedAt = process.hrtime.bigint()
  ): number | undefined {
    const startedAt = this.#startedAt.get(requestId);
    this.#startedAt.delete(requestId);
    if (startedAt === undefined) return undefined;
    return Number(finishedAt - startedAt) / 1_000_000;
  }

  discard(requestId: string): void {
    this.#startedAt.delete(requestId);
  }

  list(): RequestLogEntry[] {
    return this.#entries;
  }

  add(entry: Omit<RequestLogEntry, "id">): void {
    this.#entries.unshift({
      ...entry,
      id: `log-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    });
    this.#entries.splice(10);
  }

  clear(): RequestLogEntry[] {
    this.#entries.splice(0);
    return this.#entries;
  }
}
