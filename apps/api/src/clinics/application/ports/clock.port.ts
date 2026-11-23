/** Time source; tests replace it to move past the 7-day invitation expiry. */
export interface Clock {
  now(): Date;
}

export const CLOCK = Symbol('CLOCK');
