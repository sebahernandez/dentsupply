import { describe, expect, it } from 'vitest';
import { HostRateLimiter } from './rate-limiter.js';

function fakeClock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: (ms: number) => {
      sleeps.push(ms);
      t += ms;
      return Promise.resolve();
    },
    advance: (ms: number) => {
      t += ms;
    },
    sleeps,
  };
}

describe('HostRateLimiter', () => {
  it('no espera en la primera peticion a un host', async () => {
    const clock = fakeClock();
    const limiter = new HostRateLimiter(clock);
    await limiter.wait('a.example', 1000);
    expect(clock.sleeps).toEqual([]);
  });

  it('separa peticiones consecutivas al mismo host al menos minIntervalMs', async () => {
    const clock = fakeClock();
    const limiter = new HostRateLimiter(clock);
    const stamps: number[] = [];
    for (let i = 0; i < 3; i++) {
      await limiter.wait('a.example', 1000);
      stamps.push(clock.now());
    }
    expect(stamps[1]! - stamps[0]!).toBeGreaterThanOrEqual(1000);
    expect(stamps[2]! - stamps[1]!).toBeGreaterThanOrEqual(1000);
  });

  it('descuenta el tiempo ya transcurrido entre peticiones', async () => {
    const clock = fakeClock();
    const limiter = new HostRateLimiter(clock);
    await limiter.wait('a.example', 1000);
    clock.advance(400);
    await limiter.wait('a.example', 1000);
    expect(clock.sleeps).toEqual([600]);
  });

  it('no espera si ya paso el intervalo', async () => {
    const clock = fakeClock();
    const limiter = new HostRateLimiter(clock);
    await limiter.wait('a.example', 1000);
    clock.advance(5000);
    await limiter.wait('a.example', 1000);
    expect(clock.sleeps).toEqual([]);
  });

  it('no mezcla hosts distintos', async () => {
    const clock = fakeClock();
    const limiter = new HostRateLimiter(clock);
    await limiter.wait('a.example', 1000);
    await limiter.wait('b.example', 1000);
    expect(clock.sleeps).toEqual([]);
  });

  it('gana el intervalo mayor cuando el Crawl-delay supera al minimo propio', async () => {
    const clock = fakeClock();
    const limiter = new HostRateLimiter(clock);
    const own = 1000;
    const crawlDelayMs = 5000;
    await limiter.wait('a.example', Math.max(own, crawlDelayMs));
    await limiter.wait('a.example', Math.max(own, crawlDelayMs));
    expect(clock.sleeps).toEqual([5000]);
  });

  it('serializa correctamente a llamantes concurrentes', async () => {
    const clock = fakeClock();
    const limiter = new HostRateLimiter(clock);
    const stamps: number[] = [];
    await Promise.all(
      [0, 1, 2, 3].map(async () => {
        await limiter.wait('a.example', 1000);
        stamps.push(clock.now());
      }),
    );
    expect(stamps).toHaveLength(4);
    for (let i = 1; i < stamps.length; i++) {
      expect(stamps[i]! - stamps[i - 1]!).toBeGreaterThanOrEqual(1000);
    }
  });

  it('un fallo en sleep no bloquea a los llamantes siguientes', async () => {
    let t = 0;
    let fail = true;
    const limiter = new HostRateLimiter({
      now: () => t,
      sleep: () => {
        if (fail) {
          fail = false;
          return Promise.reject(new Error('boom'));
        }
        t += 1000;
        return Promise.resolve();
      },
    });
    await limiter.wait('h', 1000);
    await expect(limiter.wait('h', 1000)).rejects.toThrow('boom');
    await expect(limiter.wait('h', 1000)).resolves.toBeUndefined();
  });
});
