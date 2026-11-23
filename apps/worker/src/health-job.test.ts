import { describe, expect, it } from 'vitest';
import { handleHealthJob } from './health-job.js';

describe('handleHealthJob', () => {
  it('reports the processed job', () => {
    expect(handleHealthJob({ id: '7', name: 'ping' })).toEqual({
      jobId: '7',
      jobName: 'ping',
      processed: true,
    });
  });

  it('handles jobs without an id', () => {
    expect(handleHealthJob({ name: 'ping' }).jobId).toBeNull();
  });
});
