/**
 * Test seam of the comparison run: lets a test hold a comparison "in flight"
 * to prove that a repeated request shares it. Never provided in production.
 */
export const COMPARISON_HOOKS = Symbol('COMPARISON_HOOKS');

export interface ComparisonHooks {
  /** Called once the run lock is held, before computing. */
  afterLock?: () => Promise<void>;
}
