import { describe, expect, it } from 'vitest';
import { describeUserAgent } from './format';

describe('describeUserAgent', () => {
  it('summarizes common browsers', () => {
    expect(
      describeUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
      ),
    ).toBe('Chrome en macOS');
    expect(
      describeUserAgent(
        'Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Firefox/120.0',
      ),
    ).toBe('Firefox en Linux');
  });
  it('handles a missing user agent', () => {
    expect(describeUserAgent(null)).toBe('Dispositivo desconocido');
  });
});
