import type { Redis } from "ioredis";

export interface Job {
  kind: "payout" | "claim";
  id: string;
}

/** Payout job queue. Redis list when REDIS_URL is set, otherwise in-memory with the same interface. */
export interface JobQueue {
  push(job: Job): Promise<void>;
  pop(): Promise<Job | null>;
  size(): Promise<number>;
  close(): Promise<void>;
}

export class MemoryQueue implements JobQueue {
  private items: Job[] = [];
  async push(job: Job) {
    if (!this.items.some((j) => j.kind === job.kind && j.id === job.id)) this.items.push(job);
  }
  async pop() {
    return this.items.shift() ?? null;
  }
  async size() {
    return this.items.length;
  }
  async close() {}
}

export class RedisQueue implements JobQueue {
  constructor(
    private redis: Redis,
    private key = "stewra:payout-jobs",
  ) {}
  async push(job: Job) {
    const v = JSON.stringify(job);
    await this.redis.lrem(this.key, 0, v);
    await this.redis.lpush(this.key, v);
  }
  async pop() {
    const v = await this.redis.rpop(this.key);
    if (!v) return null;
    try {
      return JSON.parse(v) as Job;
    } catch {
      return null;
    }
  }
  async size() {
    return this.redis.llen(this.key);
  }
  async close() {
    await this.redis.quit().catch(() => undefined);
  }
}

export async function createQueue(redisUrl: string | undefined): Promise<JobQueue> {
  if (!redisUrl) return new MemoryQueue();
  const { Redis: RedisCtor } = await import("ioredis");
  const redis = new RedisCtor(redisUrl, { maxRetriesPerRequest: 3, lazyConnect: false });
  return new RedisQueue(redis);
}
