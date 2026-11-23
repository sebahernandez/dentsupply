import type { Clock } from '../../src/clinics/application/ports/clock.port.js';

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Controllable time: tests move it forward instead of sleeping. */
export class FakeClock implements Clock {
  private offsetMs = 0;

  now(): Date {
    return new Date(Date.now() + this.offsetMs);
  }

  advance(ms: number): void {
    this.offsetMs += ms;
  }

  reset(): void {
    this.offsetMs = 0;
  }
}
