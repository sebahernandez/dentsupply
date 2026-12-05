import type { SourceStatus, SyncRunStatus } from './types.js';

/**
 * Health of a private integration (HU-054), the ONE value the supplier sees.
 * Evaluated in this order; the first rule that applies wins.
 */
export type IntegrationHealth =
  'REQUIRES_RECONNECT' | 'SUSPENDED' | 'ERROR' | 'DELAYED' | 'HEALTHY';

/** No successful sync for this long makes an integration "delayed" (HU-034). */
export const INTEGRATION_DELAY_HOURS = 72;

export interface IntegrationHealthInput {
  sourceStatus: SourceStatus;
  /** Status of the last FINISHED run (a RUNNING one proves nothing). */
  lastRunStatus: Exclude<SyncRunStatus, 'RUNNING'> | null;
  /** When the last successful (COMPLETED) run finished. */
  lastSuccessAt: Date | null;
  /** When the source was connected, the reference of a never-synced one. */
  connectedAt: Date;
  now: Date;
}

export function integrationHealth(
  input: IntegrationHealthInput,
): IntegrationHealth {
  if (input.sourceStatus === 'REVOKED') return 'REQUIRES_RECONNECT';
  if (input.sourceStatus === 'SUSPENDED') return 'SUSPENDED';
  if (input.lastRunStatus === 'FAILED') return 'ERROR';
  if (input.lastRunStatus === 'PARTIAL') return 'DELAYED';
  const reference = input.lastSuccessAt ?? input.connectedAt;
  const ageMs = input.now.getTime() - reference.getTime();
  if (ageMs > INTEGRATION_DELAY_HOURS * 3_600_000) return 'DELAYED';
  return 'HEALTHY';
}
