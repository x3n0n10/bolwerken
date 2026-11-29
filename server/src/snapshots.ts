import { randomUUID } from 'node:crypto';
import type { OrderData, Snapshot } from './bol/types.ts';

export class SnapshotStore {
  private map = new Map<string, Snapshot>();
  private ttlMs: number;
  private now: () => number;
  constructor(ttlMs = 30 * 60_000, now = Date.now) { this.ttlMs = ttlMs; this.now = now; }

  get size() { return this.map.size; }

  private sweep() {
    // Map keeps insertion (= createdAt) order, so stop at the first live entry.
    for (const [id, s] of this.map) {
      if (this.now() - s.createdAt < this.ttlMs) break;
      this.map.delete(id);
    }
  }

  put(data: OrderData, thumbnails: Record<string, string>): Snapshot {
    this.sweep();
    const s: Snapshot = { ...data, id: randomUUID(), createdAt: this.now(), thumbnails };
    this.map.set(s.id, s);
    return s;
  }

  get(id: string): Snapshot | undefined {
    const s = this.map.get(id);
    if (s && this.now() - s.createdAt >= this.ttlMs) { this.map.delete(id); return undefined; }
    return s;
  }
}
