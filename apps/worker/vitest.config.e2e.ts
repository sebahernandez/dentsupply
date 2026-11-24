import { defineConfig } from 'vitest/config';

// Integration suite against the docker-compose Redis (BullMQ): the retry
// behaviour of the sync jobs (HU-036) is the queue's, so it is tested on the
// real queue with the real backoff strategy.
export default defineConfig({
  test: {
    include: ['test/**/*.e2e-spec.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
