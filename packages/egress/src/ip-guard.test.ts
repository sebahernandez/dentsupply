import { describe, expect, it } from 'vitest';
import { isBlockedAddress, parseIpv6 } from './ip-guard.js';

const blocked = (ip: string) => isBlockedAddress(ip).blocked;

describe('isBlockedAddress IPv4: bordes de cada rango', () => {
  const ranges: Array<[string, string, string, string, string]> = [
    // [nombre, ultima fuera abajo, primera dentro, ultima dentro, primera fuera arriba]
    ['0.0.0.0/8', '', '0.0.0.0', '0.255.255.255', '1.0.0.0'],
    ['10.0.0.0/8', '9.255.255.255', '10.0.0.0', '10.255.255.255', '11.0.0.0'],
    [
      '100.64.0.0/10 (CGNAT)',
      '100.63.255.255',
      '100.64.0.0',
      '100.127.255.255',
      '100.128.0.0',
    ],
    [
      '127.0.0.0/8',
      '126.255.255.255',
      '127.0.0.0',
      '127.255.255.255',
      '128.0.0.0',
    ],
    [
      '169.254.0.0/16',
      '169.253.255.255',
      '169.254.0.0',
      '169.254.255.255',
      '169.255.0.0',
    ],
    [
      '172.16.0.0/12',
      '172.15.255.255',
      '172.16.0.0',
      '172.31.255.255',
      '172.32.0.0',
    ],
    [
      '192.0.0.0/24',
      '191.255.255.255',
      '192.0.0.0',
      '192.0.0.255',
      '192.0.1.0',
    ],
    ['192.0.2.0/24', '192.0.1.255', '192.0.2.0', '192.0.2.255', '192.0.3.0'],
    [
      '192.88.99.0/24',
      '192.88.98.255',
      '192.88.99.0',
      '192.88.99.255',
      '192.88.100.0',
    ],
    [
      '192.168.0.0/16',
      '192.167.255.255',
      '192.168.0.0',
      '192.168.255.255',
      '192.169.0.0',
    ],
    [
      '198.18.0.0/15',
      '198.17.255.255',
      '198.18.0.0',
      '198.19.255.255',
      '198.20.0.0',
    ],
    [
      '198.51.100.0/24',
      '198.51.99.255',
      '198.51.100.0',
      '198.51.100.255',
      '198.51.101.0',
    ],
    [
      '203.0.113.0/24',
      '203.0.112.255',
      '203.0.113.0',
      '203.0.113.255',
      '203.0.114.0',
    ],
    [
      '224.0.0.0/4 (multicast)',
      '223.255.255.255',
      '224.0.0.0',
      '239.255.255.255',
      '',
    ],
    ['240.0.0.0/4 (reservado)', '', '240.0.0.0', '255.255.255.255', ''],
  ];

  for (const [
    name,
    belowOutside,
    firstInside,
    lastInside,
    aboveOutside,
  ] of ranges) {
    it(`bloquea los extremos de ${name}`, () => {
      expect(blocked(firstInside)).toBe(true);
      expect(blocked(lastInside)).toBe(true);
    });
    it(`permite las direcciones vecinas fuera de ${name}`, () => {
      if (belowOutside) expect(blocked(belowOutside)).toBe(false);
      if (aboveOutside) expect(blocked(aboveOutside)).toBe(false);
    });
  }

  it('bloquea la IP de metadatos 169.254.169.254', () => {
    const verdict = isBlockedAddress('169.254.169.254');
    expect(verdict.blocked).toBe(true);
    expect(verdict.reason).toContain('169.254');
  });

  it('bloquea el broadcast limitado 255.255.255.255', () => {
    expect(blocked('255.255.255.255')).toBe(true);
  });

  it('permite IPv4 publicas conocidas', () => {
    for (const ip of [
      '8.8.8.8',
      '1.1.1.1',
      '93.184.216.34',
      '172.15.255.255',
      '172.32.0.0',
    ]) {
      expect(blocked(ip)).toBe(false);
    }
  });
});

describe('isBlockedAddress IPv6', () => {
  it.each([
    '::',
    '::1',
    '0:0:0:0:0:0:0:1',
    '0000:0000:0000:0000:0000:0000:0000:0001',
    '::2',
    '::1.2.3.4',
    'fe80::1',
    'febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    'fec0::1',
    'fc00::1',
    'fd12:3456::1',
    'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    'ff00::1',
    'ff02::1',
    '2001:db8::1',
    '2001:db8:ffff:ffff:ffff:ffff:ffff:ffff',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '2001::1',
    '100::1',
    '100:0:0:0:ffff:ffff:ffff:ffff',
  ])('bloquea la direccion IPv6 %s', (ip) => {
    expect(blocked(ip)).toBe(true);
  });

  it.each([
    '2606:4700:4700::1111',
    '2001:4860:4860::8888',
    '2001:1::1',
    '2001:db9::1',
    '100:0:0:1::1',
    'fe7f::1',
    'fe00::1',
    'fbff::1',
    '2a00:1450:4001::1',
  ])('permite la direccion IPv6 publica %s', (ip) => {
    expect(blocked(ip)).toBe(false);
  });

  it.each([
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::FFFF:7F00:1',
    '0:0:0:0:0:ffff:7f00:1',
    '::ffff:10.0.0.1',
    '::ffff:a00:1',
    '::ffff:169.254.169.254',
    '::ffff:192.168.1.1',
    '::ffff:0.0.0.0',
  ])('bloquea IPv4 mapeada a rango bloqueado %s', (ip) => {
    expect(blocked(ip)).toBe(true);
  });

  it('permite IPv4 mapeada a una IP publica ::ffff:8.8.8.8', () => {
    expect(blocked('::ffff:8.8.8.8')).toBe(false);
    expect(blocked('::ffff:808:808')).toBe(false);
  });

  it.each([
    '64:ff9b::7f00:1',
    '64:ff9b::10.0.0.1',
    '64:ff9b::a9fe:a9fe',
    '64:ff9b::c0a8:1',
  ])('bloquea NAT64 que embebe IPv4 bloqueada %s', (ip) => {
    expect(blocked(ip)).toBe(true);
  });

  it('permite NAT64 que embebe una IPv4 publica 64:ff9b::808:808', () => {
    expect(blocked('64:ff9b::808:808')).toBe(false);
    expect(blocked('64:ff9b::8.8.8.8')).toBe(false);
  });

  it('bloquea por completo el NAT64 de uso local 64:ff9b:1::/48', () => {
    expect(blocked('64:ff9b:1::808:808')).toBe(true);
    expect(blocked('64:ff9b:1:ffff:ffff:ffff:ffff:ffff')).toBe(true);
    expect(blocked('64:ff9b:2::1')).toBe(false);
  });

  it('bloquea 6to4 con IPv4 embebida bloqueada', () => {
    expect(blocked('2002:7f00:1::')).toBe(true);
    expect(blocked('2002:a00:1::1')).toBe(true);
    expect(blocked('2002:a9fe:a9fe::')).toBe(true);
    expect(blocked('2002:c0a8:101::')).toBe(true);
  });

  it('permite 6to4 con IPv4 embebida publica', () => {
    expect(blocked('2002:808:808::')).toBe(false);
  });
});

describe('isBlockedAddress entradas no parseables', () => {
  it.each([
    '',
    ' ',
    'not-an-ip',
    'example.com',
    '1.2.3',
    '1.2.3.4.5',
    '256.1.1.1',
    '1.2.3.-4',
    '012.0.0.1',
    '0x7f.0.0.1',
    '2130706433',
    '::g',
    ':::',
    '1::2::3',
    '1:2:3:4:5:6:7',
    '1:2:3:4:5:6:7:8:9',
    '12345::1',
    'fe80::1%eth0',
    '::1%lo',
    '[::1]',
    '1.2.3.4::',
    '::1.2.3.4:1',
    '::1.2.3',
    '::ffff:1.2.3.256',
  ])('bloquea la entrada no parseable "%s"', (input) => {
    const verdict = isBlockedAddress(input);
    expect(verdict.blocked).toBe(true);
    expect(verdict.reason.length).toBeGreaterThan(0);
  });
});

describe('parseIpv6', () => {
  it('expande :: y produce 16 bytes', () => {
    expect(Array.from(parseIpv6('::1') ?? [])).toEqual([
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
    ]);
    expect(parseIpv6('1::')?.[1]).toBe(1);
  });

  it('interpreta el cuadrante punteado final', () => {
    expect(Array.from(parseIpv6('::ffff:1.2.3.4')?.slice(10) ?? [])).toEqual([
      0xff, 0xff, 1, 2, 3, 4,
    ]);
  });

  it('rechaza ids de zona', () => {
    expect(parseIpv6('fe80::1%en0')).toBeNull();
  });
});
