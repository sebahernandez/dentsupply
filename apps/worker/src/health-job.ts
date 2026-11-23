export interface HealthJobInput {
  id?: string | undefined;
  name: string;
}

export interface HealthJobResult {
  jobId: string | null;
  jobName: string;
  processed: true;
}

/** Pure handler for the example `health` queue job. */
export function handleHealthJob(job: HealthJobInput): HealthJobResult {
  return { jobId: job.id ?? null, jobName: job.name, processed: true };
}
