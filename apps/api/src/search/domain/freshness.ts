export interface LatestRun {
  status: 'COMPLETED' | 'FAILED' | 'PARTIAL';
  startedAt: Date;
}

/**
 * Freshness (HU-004, HU-006). The thresholds of HU-034/HU-035 are NOT defined
 * yet, so no age limit exists here. An offer is stale only when the latest
 * finished sync of its source began after the offer was last verified and did
 * not complete (FAILED or PARTIAL): the source could not confirm it since.
 */
export function isStale(
  verifiedAt: Date | null,
  latestRun: LatestRun | undefined,
): boolean {
  if (!latestRun) return false;
  if (latestRun.status !== 'FAILED' && latestRun.status !== 'PARTIAL') {
    return false;
  }
  return (
    verifiedAt === null || latestRun.startedAt.getTime() > verifiedAt.getTime()
  );
}

/** A source whose latest finished sync did not complete (HU-006). */
export function hasIncompleteCoverage(
  latestRun: LatestRun | undefined,
): boolean {
  return latestRun?.status === 'FAILED' || latestRun?.status === 'PARTIAL';
}
