/** Injectable clock so tests can advance days. All business logic uses clock.now(). */
export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export class ManualClock implements Clock {
  constructor(private t: number = Date.UTC(2026, 0, 5, 12, 0, 0)) {}
  now() {
    return this.t;
  }
  set(ms: number) {
    this.t = ms;
  }
  advance(ms: number) {
    this.t += ms;
  }
}

export const DAY_MS = 86_400_000;
export const nowSec = (c: Clock) => Math.floor(c.now() / 1000);
